import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Check, ImageUp, RotateCcw, TriangleAlert } from 'lucide-react'

import { extractReceipt, saveRecord } from '../lib/api.js'
import {
  analysisPixels,
  canvasToDataUrl,
  canvasToThumbnail,
  captureFromVideo,
  describeCameraError,
  fileToCanvas,
  isCameraSupported,
  startCamera,
  stopStream,
} from '../lib/camera.js'
import { ANALYSIS_WIDTH, assessCapture } from '../lib/imageQuality.js'
import {
  deletePending,
  isPersistenceAvailable,
  listPending,
  savePending,
  updatePending,
} from '../lib/pendingQueue.js'
import { assignPage } from '../lib/receiptGrouping.js'
import { cn } from '../lib/cn.js'
import { Button } from './ui/Button.jsx'
import { Dialog } from './ui/Dialog.jsx'
import { ErrorNote } from './ui/States.jsx'

const STATUS_LABEL = {
  queued: 'Queued',
  reading: 'Reading…',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Failed',
  paused: 'Rate limited',
}

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // Older mobile browsers expose getRandomValues but not randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

/**
 * The scanning flow: capture, check, extract, save.
 *
 * Four things shape it.
 *
 * A bad photo is caught the moment it is taken, while the receipt is still in
 * front of you — a retake then costs nothing, an hour later it costs another
 * trip to the shoebox.
 *
 * Extraction runs in the background while you keep shooting, one page at a
 * time so a stack of twenty does not trip the vision API's rate limit.
 *
 * Captures are written to IndexedDB before extraction, so a failure, a reload
 * or a locked phone does not mean photographing the stack again.
 *
 * Consecutive pages of one invoice are stitched back together: only the first
 * page carries the date, odometer and shop name, and the rest inherit them.
 */
export function ReceiptUploader({ vehicleId, itemKeys, onSaved, children }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const fileInputRef = useRef(null)
  const mounted = useRef(false)
  const workingRef = useRef(false)
  // The document being assembled, carried across pages of one invoice.
  const documentRef = useRef(null)
  const groupIdRef = useRef(null)

  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState(null)
  const [starting, setStarting] = useState(false)
  const [pending, setPending] = useState(null) // a capture that failed the check
  const [items, setItems] = useState([])
  const [ready, setReady] = useState(false)
  const [restored, setRestored] = useState(0)
  const [durable, setDurable] = useState(true)
  const [pausedUntil, setPausedUntil] = useState(null)
  const [picking, setPicking] = useState(null)
  const [discardId, setDiscardId] = useState(null)
  const discardOpen = useRef(false)
  const [removing, setRemoving] = useState(false)

  const stopCamera = useCallback(() => {
    stopStream(streamRef.current)
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraOn(false)
  }, [])

  // Releasing the camera when the component goes away matters: on a phone the
  // recording indicator stays lit otherwise.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stopCamera()
    }
  }, [stopCamera])

  // Anything left over from a previous session — a batch that hit a quota, or a
  // tab that got discarded — comes back rather than needing a re-scan.
  useEffect(() => {
    let active = true
    ;(async () => {
      const available = await isPersistenceAvailable()
      if (!active) return
      setDurable(available)
      const rows = available ? await listPending(vehicleId) : []
      if (!active) return
      setReady(true)
      if (!rows.length) return
      documentRef.current = rows[0].previous?.document
      groupIdRef.current = rows[0].previous?.receiptGroup
      if (rows[0].status === 'paused') setPausedUntil(rows[0].until)
      setItems(rows.map((row) =>
        ['failed', 'paused'].includes(row.status) ? row : { ...row, status: 'queued', error: null },
      ))
      setRestored(rows.length)
    })()
    return () => {
      active = false
    }
  }, [vehicleId])

  async function openCamera() {
    setCameraError(null)
    setStarting(true)
    try {
      const stream = await startCamera()
      if (!mounted.current) return stopStream(stream)
      streamRef.current = stream
      setCameraOn(true)
    } catch (err) {
      setCameraError(describeCameraError(err))
    } finally {
      setStarting(false)
    }
  }

  // The <video> mounts only once `cameraOn` flips, and unmounts again while a
  // retake prompt is showing, so the stream is attached after every commit that
  // brings it back rather than once when the camera opens.
  useEffect(() => {
    if (!cameraOn || pending || !videoRef.current || !streamRef.current) return
    videoRef.current.srcObject = streamRef.current
    videoRef.current.play?.().catch(() => {})
  }, [cameraOn, pending])

  /** Downscales, encodes, and runs the quality gate. */
  const prepare = useCallback(
    (canvas) => ({
      id: newId(),
      vehicleId,
      dataUrl: canvasToDataUrl(canvas),
      thumb: canvasToThumbnail(canvas),
      quality: assessCapture(analysisPixels(canvas, ANALYSIS_WIDTH)),
      capturedAt: Date.now(),
    }),
    [vehicleId],
  )

  const enqueue = useCallback(async (shot) => {
    // Persist first, queue second: a capture that never reaches storage is one
    // a crash would lose.
    const previous = { document: documentRef.current, receiptGroup: groupIdRef.current }
    const persisted = await savePending({ ...shot, status: 'queued', previous })
    if (!persisted) setDurable(false)
    setItems((current) => [...current, { ...shot, status: 'queued', persisted }])
  }, [])

  function capture() {
    try {
      const shot = prepare(captureFromVideo(videoRef.current))
      // A failed check stops only this one shot; everything already queued
      // keeps processing behind the prompt.
      if (shot.quality.ok) enqueue(shot)
      else setPending(shot)
    } catch (err) {
      setCameraError(err.message)
    }
  }

  function keepPending() {
    enqueue(pending)
    setPending(null)
  }

  async function onFilesPicked(event) {
    const files = [...(event.target.files ?? [])]
    event.target.value = '' // let the same file be picked again after a retry
    setCameraError(null)
    for (const [index, file] of files.entries()) {
      setPicking(`Preparing photo ${index + 1} of ${files.length}…`)
      try {
        // Picked files run the identical gate, but a poor one is queued anyway
        // with its warning attached. There is no "retake" available for a photo
        // someone else took last year, and refusing it outright would just lose
        // the record.
        await enqueue(prepare(await fileToCanvas(file)))
      } catch (err) {
        setCameraError((previous) =>
          [previous, `Could not add ${file.name}. ${err.message}`].filter(Boolean).join(' '),
        )
      }
    }
    setPicking(null)
  }

  // --- background pipeline -------------------------------------------------
  // One page at a time, on purpose: a stack of twenty receipts fired at once
  // would hit the vision API's rate limit and fail most of them.
  useEffect(() => {
    if (workingRef.current) return
    if (pausedUntil || discardId) return

    // Later pages may depend on this one's header, so never skip a failed page.
    const next = items.find((item) => item.status !== 'saved')
    if (next?.status !== 'queued') return

    workingRef.current = true
    const patch = (id, changes) =>
      setItems((current) => current.map((i) => (i.id === id ? { ...i, ...changes } : i)))

    ;(async () => {
      try {
        let prepared = next.prepared
        if (!prepared) {
          patch(next.id, { status: 'reading' })
          const { extraction } = await extractReceipt({ image: next.dataUrl, itemKeys })
          if (!mounted.current) return
          const assigned = assignPage(documentRef.current, extraction)
          prepared = {
            ...assigned,
            receiptGroup: assigned.isNewDocument ? newId() : groupIdRef.current,
            // Legacy captures could have non-UUID local keys.
            pageId: next.id.startsWith('p-') ? newId() : next.id,
          }
        }

        // A reload during a retry must resume this save, without showing the
        // previous quota error or running OCR on the same image again.
        const saving = { prepared, status: 'saving', error: null }
        if (!await updatePending(next.id, saving)) setDurable(false)
        if (!mounted.current) return
        const { page, document, isNewDocument, receiptGroup, pageId } = prepared
        patch(next.id, saving)
        const result = await saveRecord({
          vehicleId,
          pageId,
          extraction: { ...page, receiptGroup },
        })

        documentRef.current = document
        groupIdRef.current = result.receiptGroup
        const previous = { document, receiptGroup: result.receiptGroup }
        if (!await deletePending(next.id, previous)) setDurable(false)
        patch(next.id, {
          status: 'saved',
          dataUrl: null,
          prepared: null,
          summary: describePage(page, isNewDocument),
        })
        onSaved?.({ extraction: page, ...result })
      } catch (err) {
        if (err.status === 429) {
          // Not a failure of this page — the API is asking us to slow down. Put
          // it back in the queue and wait, so a long batch finishes late rather
          // than half-done.
          const daily = err.quotaScope === 'daily'
          const wait = daily ? null : Math.max(1, err.retryAfter ?? 60)
          const status = daily ? 'failed' : 'paused'
          const until = daily ? null : Date.now() + wait * 1000
          const error = daily
            ? 'Daily scan limit reached. Retry this page after the limit resets.'
            : `Scan limit reached. Retrying automatically at ${new Date(until).toLocaleTimeString()}.`
          if (!await updatePending(next.id, { status, error, until })) setDurable(false)
          patch(next.id, { status, error })
          setPausedUntil(until)
        } else {
          if (!await updatePending(next.id, { status: 'failed', error: err.message })) setDurable(false)
          patch(next.id, { status: 'failed', error: err.message, dataUrl: next.dataUrl })
        }
      } finally {
        workingRef.current = false
        // Nudge the effect to look for the next queued item.
        setItems((current) => [...current])
      }
    })()
  }, [items, itemKeys, vehicleId, onSaved, pausedUntil, discardId])

  // While paused, wait out the delay the API asked for, then let the pipeline
  // pick the queue back up. An already-elapsed deadline still goes through the
  // timer rather than setting state during the effect body.
  useEffect(() => {
    if (!pausedUntil || discardId) return undefined
    const timer = setTimeout(
      () => {
        if (discardOpen.current) return
        setPausedUntil(null)
        setItems((current) =>
          current.map((i) => (i.status === 'paused' ? { ...i, status: 'queued', error: null } : i)),
        )
      },
      Math.max(0, pausedUntil - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [pausedUntil, discardId])

  const retry = (id) => {
    setItems((current) =>
      current.map((i) => (i.id === id ? { ...i, status: 'queued', error: null } : i)),
    )
  }

  function confirmDiscard(id) {
    // Block a timeout that fires between the click and the effect cleanup.
    discardOpen.current = Boolean(id)
    setDiscardId(id)
  }

  const remove = async (item) => {
    setRemoving(true)
    const removed = item.persisted === false || await deletePending(item.id)
    if (!removed) {
      setDurable(false)
      const error = 'Could not discard this photo from device storage. Try discarding again or retry the scan.'
      await updatePending(item.id, { status: 'failed', error })
      setItems((current) => current.map((i) =>
        i.id === item.id ? { ...i, status: 'failed', error } : i,
      ))
    } else {
      setItems((current) => current.filter((i) => i.id !== item.id))
    }
    setRemoving(false)
    confirmDiscard(null)
  }

  if (!ready) return <p role="status">Checking for unfinished scans…</p>

  const saved = items.filter((i) => i.status === 'saved').length
  const current = items.findIndex((item) => item.status !== 'saved')
  const active = items[current]
  const complete = saved === items.length && !picking
  const confirming = active?.id === discardId && ['failed', 'paused'].includes(active.status)

  return (
    <div className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <ErrorNote>{cameraError}</ErrorNote>

      {restored > 0 ? (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-muted">
          Picked up {restored} {restored === 1 ? 'page' : 'pages'} from last time.
        </p>
      ) : null}

      {!durable ? (
        <p role="alert" className="rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn-text">
          Device storage is unavailable or full. Keep this screen open and retain your originals
          until you confirm every page in the service log.
        </p>
      ) : null}

      {pending ? (
        <RetakePrompt shot={pending} onRetake={() => setPending(null)} onKeep={keepPending} />
      ) : cameraOn ? (
        <div className="overflow-hidden rounded-xl border border-line bg-black">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="max-h-[52dvh] w-full object-contain"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 bg-surface p-3">
            <Button variant="ghost" onClick={stopCamera}>
              Done
            </Button>
            <Button size="lg" onClick={capture} className="flex-auto justify-center">
              <Camera size={18} aria-hidden="true" />
              Capture
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {isCameraSupported() ? (
            <Button
              size="lg"
              onClick={openCamera}
              loading={starting}
              disabled={Boolean(picking)}
              className="flex-auto justify-center px-3"
            >
              <Camera size={18} aria-hidden="true" />
              Camera
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="lg"
            disabled={Boolean(picking) || starting}
            className="flex-auto justify-center px-3"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageUp size={18} aria-hidden="true" />
            Choose photos
          </Button>
          <input
            ref={fileInputRef}
            aria-label="Receipt photos"
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={onFilesPicked}
          />
        </div>
      )}

      <div role="status" aria-atomic="true" className="empty:hidden">
        {picking ? <p className="mb-2 text-sm text-muted">{picking}</p> : null}
        {items.length > 0 ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <h2 className="font-display text-lg font-semibold">
                {complete ? 'Scan complete' : active?.status === 'failed' || pausedUntil ? 'Scan paused' : 'Scan progress'}
              </h2>
              <span className="text-sm text-muted tnum">{saved} of {items.length} saved</span>
            </div>
            {active ? (
              <span className="sr-only">
                Page {current + 1}. {STATUS_LABEL[active.status]} {active.error}
              </span>
            ) : null}
            <div className={cn('mt-2 flex', items.length <= 32 && 'gap-1')} aria-hidden="true">
              {items.map(({ id, status }) => (
                <span key={id} className={cn(
                  'h-1.5 min-w-0 flex-1 rounded-full bg-line-strong',
                  status === 'saved' && 'bg-ok',
                  status === 'failed' && 'bg-bad',
                  status === 'paused' && 'bg-warn',
                )} />
              ))}
            </div>
          </>
        ) : null}
      </div>

      {items.length > 0 ? (
        <>
          <ol aria-label="Receipt pages" className="flex flex-col gap-3">
            {items.map((item, index) => (
              <QueueRow
                key={item.id}
                item={item}
                number={index + 1}
                onRetry={retry}
                onDiscard={confirmDiscard}
              />
            ))}
          </ol>
          {complete ? children : null}
        </>
      ) : null}

      <Dialog
        open={confirming}
        onOpenChange={(open) => { if (!open && !removing) confirmDiscard(null) }}
        title={`Discard page ${current + 1}?`}
        description="This removes the photo from the queue. Saved records stay in your service log."
      >
        <div className="flex flex-wrap gap-2 pb-4">
          <Button variant="secondary" className="flex-auto justify-center" disabled={removing} onClick={() => confirmDiscard(null)}>
            Keep page
          </Button>
          <Button variant="danger" className="flex-auto justify-center" loading={removing} onClick={() => remove(active)}>
            Discard page
          </Button>
        </div>
      </Dialog>
    </div>
  )
}

function RetakePrompt({ shot, onRetake, onKeep }) {
  return (
    <div className="overflow-hidden rounded-xl border border-warn/40 bg-surface">
      <img src={shot.thumb} alt="" className="max-h-[52dvh] w-full object-contain" />
      <div className="flex flex-col gap-3 px-4 py-3">
        <p role="alert" className="text-sm text-warn-text">{shot.quality.message}</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={onRetake} className="flex-1 justify-center">
            <RotateCcw size={16} aria-hidden="true" />
            Retake
          </Button>
          <Button variant="secondary" onClick={onKeep}>
            Use anyway
          </Button>
        </div>
      </div>
    </div>
  )
}

function QueueRow({ item, number, onRetry, onDiscard }) {
  const failed = item.status === 'failed'
  const saved = item.status === 'saved'
  const paused = item.status === 'paused'

  return (
    <li className={cn(
      'rounded-xl border border-line bg-surface p-3',
      failed && 'border-bad/50',
    )}>
      <div className="flex items-start gap-3">
        <img src={item.thumb} alt="" className="h-16 w-12 shrink-0 rounded border border-line object-contain" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h3 className="font-semibold">Page {number}</h3>
            <span className={cn(
              'inline-flex items-center gap-1 rounded-md bg-surface-raised px-2 py-1 text-sm font-medium',
              failed && 'bg-bad-soft text-bad-text',
              saved && 'bg-ok-soft text-ok-text',
              paused && 'bg-warn-soft text-warn-text',
            )}>
              {saved ? <Check size={16} aria-hidden="true" /> : null}
              {STATUS_LABEL[item.status]}
            </span>
          </div>
          {item.error || item.summary ? (
            <p className="mt-1 text-sm text-muted">{item.error || item.summary}</p>
          ) : null}
          {item.quality?.ok === false ? (
            <p className="mt-1 flex gap-1.5 text-sm text-warn-text">
              <TriangleAlert size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
              {saved ? 'Check the saved details. The photo was hard to read.' : item.quality.message}
            </p>
          ) : null}
        </div>
      </div>
      {failed || paused ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {failed ? (
            <Button
              className="flex-auto justify-center"
              aria-label={`Retry page ${number}`}
              onClick={() => onRetry(item.id)}
            >
              <RotateCcw size={16} aria-hidden="true" />
              Retry
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className="flex-auto justify-center"
            aria-label={`Discard page ${number}`}
            onClick={() => onDiscard(item.id)}
          >
            Discard
          </Button>
        </div>
      ) : null}
    </li>
  )
}

function describePage(page, isNewDocument) {
  const bits = []
  if (!isNewDocument) bits.push('Same visit')
  if (page.serviceDate) bits.push(page.serviceDate)
  if (page.mileage) bits.push(`${page.mileage.toLocaleString('en-US')} mi`)
  bits.push(`${page.lineItems.length} ${page.lineItems.length === 1 ? 'item' : 'items'}`)
  return bits.join(' · ')
}

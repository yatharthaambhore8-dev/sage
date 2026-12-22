import { call } from '../lib/api'
import { showError, useSage } from '../state/store'

const open = (): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })

function explain(error: unknown): void {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotFoundError') showError('No camera found', 'Connect a camera and try again.')
  else {
    showError(
      "The camera can't be opened",
      'Another app may be using it, or Windows is blocking it. Check Privacy & security > Camera.'
    )
  }
}

export function stopCamera(): void {
  useSage
    .getState()
    .camera?.getTracks()
    .forEach((t) => t.stop())
  useSage.setState({ camera: null })
  void call('camera:state', { on: false })
}

export async function toggleCamera(): Promise<void> {
  if (useSage.getState().camera) return stopCamera()
  try {
    const camera = await open()
    camera.getVideoTracks()[0]!.onended = stopCamera
    useSage.setState({ camera })
    await call('camera:state', { on: true })
  } catch (error) {
    explain(error)
  }
}

/** One picture. Uses the running camera, or switches it on briefly with the preview showing. */
export async function grabCameraFrame(): Promise<Uint8Array | null> {
  const running = useSage.getState().camera
  let camera = running
  try {
    camera ??= await open()
    if (!running) useSage.setState({ camera })
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = camera
    await video.play()
    // A camera that was just switched on needs a moment to adjust to the light.
    if (!running) await new Promise((r) => setTimeout(r, 900))
    const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
    return new Uint8Array(await blob.arrayBuffer())
  } catch (error) {
    explain(error)
    return null
  } finally {
    if (!running) {
      camera?.getTracks().forEach((t) => t.stop())
      useSage.setState({ camera: null })
    }
  }
}

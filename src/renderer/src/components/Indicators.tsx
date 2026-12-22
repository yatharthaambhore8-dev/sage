import { Eye, MonitorUp } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { stopCamera } from '../audio/camera'
import { useSage } from '../state/store'
import { toggleSharing } from './SharePicker'

const chip =
  'flex max-w-[240px] items-center gap-2 rounded-full border border-warning/50 bg-ink/85 py-1 pr-1.5 pl-3 text-[13px]'
const stop = 'rounded-full bg-warning/16 px-2 py-0.5 text-warning hover:bg-warning/28'

/** Always visible while Sage can see something. */
export function Indicators() {
  const { sharing, camera, capturing } = useSage()
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (video.current) video.current.srcObject = camera
  }, [camera])

  return (
    <div role="status" className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
      {sharing && (
        <div className={chip}>
          <MonitorUp size={14} className="shrink-0 text-warning" />
          <span className="truncate">Sharing {sharing}</span>
          <button type="button" className={stop} onClick={toggleSharing}>
            Stop
          </button>
        </div>
      )}
      {capturing && (
        <div className={`${chip} pr-3`}>
          <Eye size={14} className="shrink-0 text-warning" />
          Looking at your screen
        </div>
      )}
      {camera && (
        <div className="w-[150px] overflow-hidden rounded-[12px] border border-warning/50 bg-ink">
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            className="aspect-video w-full -scale-x-100 object-cover"
          />
          <div className="flex items-center justify-between py-1 pr-1.5 pl-2.5 text-[13px]">
            Camera on
            <button type="button" className={stop} onClick={stopCamera}>
              Stop
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

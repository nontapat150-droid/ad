import { ChevronLeft, ChevronRight, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.5;
const clampZoom = (value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 2) / 2));

export function ImageLightbox({
  image,
  images,
  index = 0,
  onNavigate,
  onClose,
}) {
  const list = images?.length ? images : image ? [image] : [];
  const current = images?.length ? (images[index] ?? null) : image;
  const canMove = list.length > 1 && Boolean(onNavigate);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [prevUrl, setPrevUrl] = useState(current?.url);
  const bodyRef = useRef(null);
  const dragRef = useRef({ active: false, moved: false, x: 0, y: 0, left: 0, top: 0 });

  if (current?.url !== prevUrl) {
    setPrevUrl(current?.url);
    setFailed(false);
    setRetry(0);
    setZoom(1);
    setPanning(false);
  }

  function resetView() {
    setZoom(1);
    setPanning(false);
    dragRef.current.active = false;
    dragRef.current.moved = false;
    bodyRef.current?.scrollTo(0, 0);
  }

  useEffect(() => {
    dragRef.current.active = false;
    dragRef.current.moved = false;
    bodyRef.current?.scrollTo(0, 0);
  }, [current?.url]);

  useEffect(() => {
    if (!current) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
      if (canMove && event.key === 'ArrowLeft') onNavigate((index - 1 + list.length) % list.length);
      if (canMove && event.key === 'ArrowRight') onNavigate((index + 1) % list.length);
      if (!failed && (event.key === '+' || event.key === '=')) {
        event.preventDefault();
        setZoom((z) => clampZoom(z + ZOOM_STEP));
      }
      if (!failed && (event.key === '-' || event.key === '_')) {
        event.preventDefault();
        setZoom((z) => clampZoom(z - ZOOM_STEP));
      }
      if (!failed && event.key === '0') {
        event.preventDefault();
        resetView();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, failed, canMove, index, list.length, onNavigate, onClose]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !current || failed) return undefined;
    const onWheel = (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setZoom((z) => clampZoom(z + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [current, failed]);

  if (!current) return null;
  const zoomed = zoom > 1;

  return (
    <div className="lightbox-backdrop" role="dialog" aria-modal="true" aria-label={current.title} onClick={onClose}>
      <div className="lightbox-card" onClick={(event) => event.stopPropagation()}>
        <div className="lightbox-head">
          <span className="lightbox-title">{canMove ? `(${index + 1}/${list.length}) ` : ''}{current.title}</span>
          <div className="lightbox-actions">
            {!failed && (
              <>
                <button
                  type="button"
                  className="lightbox-close"
                  aria-label="ย่อรูป"
                  disabled={zoom <= MIN_ZOOM}
                  onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
                >
                  <ZoomOut size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="lightbox-close lightbox-zoom-label"
                  aria-label="รีเซ็ตขนาดรูป"
                  disabled={zoom === MIN_ZOOM}
                  onClick={resetView}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  className="lightbox-close"
                  aria-label="ขยายรูป"
                  disabled={zoom >= MAX_ZOOM}
                  onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
                >
                  <ZoomIn size={18} aria-hidden="true" />
                </button>
              </>
            )}
            {canMove && (
              <>
                <button
                  type="button"
                  className="lightbox-close"
                  aria-label="รูปก่อนหน้า"
                  onClick={() => onNavigate((index - 1 + list.length) % list.length)}
                >
                  <ChevronLeft size={20} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="lightbox-close"
                  aria-label="รูปถัดไป"
                  onClick={() => onNavigate((index + 1) % list.length)}
                >
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" className="lightbox-close" aria-label="ปิดรูปภาพ" onClick={onClose}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div
          ref={bodyRef}
          className={`lightbox-body${zoomed ? ' is-zoomed' : ''}${panning ? ' is-panning' : ''}`}
          onPointerMove={(event) => {
            const d = dragRef.current;
            const el = bodyRef.current;
            if (!d.active || !el) return;
            const dx = event.clientX - d.x;
            const dy = event.clientY - d.y;
            if (Math.abs(dx) >= 5 || Math.abs(dy) >= 5) d.moved = true;
            if (d.moved) {
              el.scrollLeft = d.left - dx;
              el.scrollTop = d.top - dy;
            }
          }}
          onPointerUp={() => { dragRef.current.active = false; setPanning(false); }}
          onPointerCancel={() => { dragRef.current.active = false; setPanning(false); }}
          onPointerLeave={() => { dragRef.current.active = false; setPanning(false); }}
        >
          {failed ? (
            <div className="empty" style={{ color: '#e2e8f0' }}>
              <strong>โหลดรูปขนาดเต็มไม่สำเร็จ</strong>
              <p>ตรวจสอบอินเทอร์เน็ตแล้วลองโหลดใหม่อีกครั้ง</p>
              <button
                type="button"
                className="button secondary small"
                onClick={() => { setFailed(false); setRetry((n) => n + 1); }}
              >
                <RefreshCw size={15} aria-hidden="true" />โหลดรูปใหม่
              </button>
            </div>
          ) : (
            <img
              src={retry ? `${current.url}${current.url.includes('?') ? '&' : '?'}r=${retry}` : current.url}
              alt={current.title}
              width={800}
              height={600}
              draggable={false}
              style={zoomed ? { height: `${Math.round(zoom * 80)}vh`, width: 'auto', maxWidth: 'none', maxHeight: 'none' } : undefined}
              onPointerDown={(event) => {
                if (!zoomed || event.pointerType !== 'mouse' || event.button !== 0) return;
                const el = bodyRef.current;
                dragRef.current = {
                  active: true,
                  moved: false,
                  x: event.clientX,
                  y: event.clientY,
                  left: el?.scrollLeft ?? 0,
                  top: el?.scrollTop ?? 0,
                };
                setPanning(true);
              }}
              onClick={() => {
                if (dragRef.current.moved) {
                  dragRef.current.moved = false;
                  return;
                }
                if (zoomed) resetView();
                else setZoom(2.5);
              }}
              onError={() => setFailed(true)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

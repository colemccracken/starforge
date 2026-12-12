import { useRef, useState } from "preact/hooks";
import trailerUrl from "../assets/starforge-trailer.mp4";
import { Glyph } from "./Glyph";

export function Trailer() {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  function watch() {
    const player = video.current!;
    setFailed(false);
    dialog.current!.showModal();
    // Start in the click handler so mobile browsers can play with sound.
    player.src = trailerUrl;
    void player.play().catch(() => {
      // Native controls remain available if the browser requires another tap.
    });
  }

  function stop() {
    const player = video.current!;
    player.pause();
    player.removeAttribute("src");
    player.load();
  }

  return (
    <>
      <button class="trailer" type="button" aria-haspopup="dialog" onClick={watch}>
        <span class="trailer__play">
          <Glyph name="play" />
        </span>
        <span>
          Watch trailer
          <span class="trailer__time num">1:00</span>
        </span>
      </button>
      <dialog
        ref={dialog}
        class="cinema"
        aria-label="Starforge trailer"
        onClose={stop}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div class="cinema__bar">
          <Glyph name="mark" />
          <span class="label">Starforge</span>
          <button class="icon-btn" type="button" aria-label="Close trailer" onClick={() => dialog.current!.close()}>
            <Glyph name="close" />
          </button>
        </div>
        <video ref={video} aria-label="Starforge gameplay trailer" controls playsInline preload="none" onError={() => setFailed(true)} />
        {failed && (
          <p role="alert">
            The trailer couldn’t play. <a href={trailerUrl}>Open the video directly</a>
          </p>
        )}
      </dialog>
    </>
  );
}

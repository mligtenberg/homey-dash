import type Hls from 'hls.js';
import { DestroyRef, Directive, effect, ElementRef, inject, input, output, untracked } from '@angular/core';
import { t } from '@homey-dash/i18n';

/**
 * Plays an HLS stream in a video element: hls.js, or the screen's own player where that cannot run (Safari on iPhone).
 * `failed` hears why it cannot go on. Answers the hls.js player to destroy when the video goes, if it is one.
 */
export async function attachHls(video: HTMLVideoElement, url: string, failed: (message: string) => void): Promise<Hls | undefined> {
  // hls.js first: it only picks what the screen can decode. Where it cannot run (iPhone's Safari has no MSE) the screen's own player does.
  const { default: HlsPlayer } = await import('hls.js');
  if (HlsPlayer.isSupported()) {
    const hls = new HlsPlayer();
    hls.on(HlsPlayer.Events.ERROR, (_, data) => data.fatal && failed(t('The stream cannot be played.')));
    hls.loadSource(url);
    hls.attachMedia(video);
    return hls;
  }
  if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = url;
  else failed(t('This screen cannot play the stream.'));
  return undefined;
}

/** What a video element plays: a file, or an HLS stream when the address is a playlist's (`.m3u8`). */
@Directive({ selector: 'video[hdVideoSrc]' })
export class VideoSource {
  readonly hdVideoSrc = input.required<string>();
  /** The HLS stream cannot be played; a file that cannot be says so with the element's own `error`. */
  readonly streamFailed = output<void>();

  private readonly video = inject<ElementRef<HTMLVideoElement>>(ElementRef).nativeElement;
  private hls?: Hls;
  private attached = 0;

  constructor() {
    effect(() => {
      const url = this.hdVideoSrc();
      untracked(() => void this.attach(url));
    });
    inject(DestroyRef).onDestroy(() => this.detach());
  }

  private detach() {
    this.attached++;
    this.hls?.destroy();
    this.hls = undefined;
  }

  private async attach(url: string) {
    this.detach();
    if (!url.endsWith('.m3u8')) {
      this.video.src = url;
      return;
    }
    const mine = this.attached;
    const current = () => mine === this.attached;
    const hls = await attachHls(this.video, url, () => current() && this.streamFailed.emit());
    // Closed, or on to the next episode, while hls.js was loading.
    if (current()) this.hls = hls;
    else hls?.destroy();
  }
}

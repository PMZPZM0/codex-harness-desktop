/** 视频首帧缩略图（单播放器队列抽帧，见 video-poster.mjs 头注）。 */
export function videoPosterOf(path: string): string;
export function watchVideoPoster(path: string, url: string, cb: (poster: string) => void): () => void;

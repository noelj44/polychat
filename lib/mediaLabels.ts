import type { LangCode } from "./languages";

/** Notification text for photos/videos in every chat language (no translation call needed). */
export const MEDIA_LABELS: Record<LangCode, { image: string; video: string }> = {
  de: { image: "Foto", video: "Video" },
  en: { image: "Photo", video: "Video" },
  es: { image: "Foto", video: "Vídeo" },
  tr: { image: "Fotoğraf", video: "Video" },
  fr: { image: "Photo", video: "Vidéo" },
  it: { image: "Foto", video: "Video" },
  pt: { image: "Foto", video: "Vídeo" },
  ru: { image: "Фото", video: "Видео" },
  ar: { image: "صورة", video: "فيديو" },
  pl: { image: "Zdjęcie", video: "Wideo" },
  ja: { image: "写真", video: "動画" },
  ko: { image: "사진", video: "동영상" },
  zh: { image: "照片", video: "视频" },
};

export const MEDIA_EMOJI = { image: "📷", video: "🎥" } as const;

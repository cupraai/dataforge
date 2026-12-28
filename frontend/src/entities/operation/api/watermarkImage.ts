import { requestJson } from "@/shared/api/http";
import type { WatermarkImageInfo } from "@/shared/types";

export const WATERMARK_IMAGE_URL = "/api/automation/watermark/image";

export async function fetchWatermarkImageInfo(signal?: AbortSignal): Promise<WatermarkImageInfo> {
  return requestJson<WatermarkImageInfo>(`${WATERMARK_IMAGE_URL}/info`, { signal });
}

export async function uploadWatermarkImage(file: File): Promise<WatermarkImageInfo> {
  const body = new FormData();
  body.append("file", file, file.name);
  return requestJson<WatermarkImageInfo>(WATERMARK_IMAGE_URL, { method: "PUT", body });
}

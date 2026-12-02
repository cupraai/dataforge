import { postJson } from "@/shared/api/http";
import type {
  QualityCheckRequest,
  QualityCheckResponse,
  QualityDismissRequest,
  QualityDismissResponse,
} from "@/shared/types";

export async function dismissQualityFindings(paths: string[]): Promise<QualityDismissResponse> {
  const body: QualityDismissRequest = { paths };
  return postJson<QualityDismissResponse>("/api/quality/dismiss", body);
}

export async function checkMediaQuality(path: string): Promise<QualityCheckResponse> {
  const body: QualityCheckRequest = { path };
  return postJson<QualityCheckResponse>("/api/quality/check", body);
}

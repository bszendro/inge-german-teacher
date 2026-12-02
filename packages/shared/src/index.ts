export type Variant = "DE" | "CH";

export interface CaptureRequest {
  url: string;
  title: string;
  variant: Variant;
  /** Field name -> extracted text. */
  fields: Record<string, string>;
}

export interface CaptureResponse {
  articleId: number;
  /** "created" | "updated" | "unchanged" */
  status: "created" | "updated" | "unchanged";
}

export interface ErrorResponse { error: string }

export const TOKEN_HEADER = "x-inge-token";
export const DEFAULT_PORT = 8787;

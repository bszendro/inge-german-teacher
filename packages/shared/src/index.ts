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

export interface LookupRequest {
  url: string;
  field: string;
  /** Offset of the word in the stored field text. */
  offset: number;
  word: string;
}

export interface LookupResponse {
  entryId: number;
  lemma: string;
  gloss: string;
  /** English translation of the word as used in the sentence. */
  translation: string;
}

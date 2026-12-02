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

/** What the popup shows for one entry; generated once and cached on the entry. */
export interface EntryContent {
  grammar: {
    /** "der" | "die" | "das" for nouns, else null. */
    article: string | null;
    plural: string | null;
    /** Separable prefix of a separable verb (anfangen -> "an"), else null. */
    separablePrefix: string | null;
  };
  /** "common" or the variant the word belongs to. */
  variant: "common" | Variant;
  /** For a variant-specific word: the other variant's equivalent (Velo -> Fahrrad). */
  otherVariant: string | null;
  thisMeaning: {
    english: string;
    /** At least two. */
    englishExamples: string[];
    hungarian: string;
    hungarianExample: string;
  };
  /** Other meanings of the lemma; English only. May be empty. */
  otherMeanings: Array<{ english: string; example: string }>;
}

export interface LookupResponse {
  entryId: number;
  lemma: string;
  gloss: string;
  content: EntryContent;
}

export interface CreateQuizRequest { url: string }

export interface CreateQuizResponse {
  /** The quiz page; the random id in it is the only access control for the page. */
  quizUrl: string;
}

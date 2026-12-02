// Injected into the tab on demand (chrome.scripting), never statically.
import { captureFields, type FieldSpec } from "./extract.ts";

declare global { interface Window { __ingeCapture?: (specs: FieldSpec[]) => ReturnType<typeof captureFields> & { url: string; title: string } } }

window.__ingeCapture = (specs) => ({ ...captureFields(document, specs), url: location.href, title: document.title });

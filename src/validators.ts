import { error, hasOwn } from "./errors.ts";

export function requireString(v: unknown, op = "string"): string {
  if (typeof v !== "string") throw error("INVALID_ARGUMENT", op);
  return v;
}
export function requireBoolean(v: unknown, op = "boolean"): boolean {
  if (typeof v !== "boolean") throw error("INVALID_ARGUMENT", op);
  return v;
}
export function requireFiniteNumber(v: unknown, op = "number"): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw error("INVALID_ARGUMENT", op);
  return v;
}
export function requireIntegerInRange(v: unknown, min: number, max: number, op = "integer"): number {
  const n = requireFiniteNumber(v, op);
  if (!Number.isInteger(n) || !Number.isInteger(min) || !Number.isInteger(max) || n < min || n > max)
    throw error("INVALID_ARGUMENT", op);
  return n;
}
export const VOID_TAGS = Object.freeze(["input", "img", "br", "hr", "wbr", "col", "source"] as const);
export const FORM_CONTROL_TAGS = Object.freeze([
  "input", "textarea", "select", "option", "optgroup", "button", "fieldset", "legend", "label", "output",
] as const);
export const ALLOWED_INPUT_TYPES = Object.freeze([
  "text",
  "number",
  "email",
  "tel",
  "url",
  "search",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "range",
  "color",
  "checkbox",
  "radio",
] as const);
export const ALLOWED_BUTTON_TYPES = Object.freeze(["button"] as const);
export const FORMATTING_TAGS = Object.freeze([
  "strong",
  "em",
  "small",
  "b",
  "i",
  "u",
  "code",
  "kbd",
  "samp",
  "var",
  "sub",
  "sup",
  "mark",
  "abbr",
  "cite",
] as const);
export const LIST_TYPES = Object.freeze(["ordered", "unordered", "description"] as const);
const inputTypes = new Set<string>(ALLOWED_INPUT_TYPES);
export const isInputTypeAllowed = (v: unknown): v is (typeof ALLOWED_INPUT_TYPES)[number] =>
  typeof v === "string" && inputTypes.has(v);
export const isButtonTypeAllowed = (v: unknown): v is (typeof ALLOWED_BUTTON_TYPES)[number] =>
  typeof v === "string" && (ALLOWED_BUTTON_TYPES as readonly string[]).includes(v);
export const isAttrKeySafe = (v: unknown) => typeof v === "string" && /^[a-z][a-z0-9-]*$/.test(v);
const mimeToken = "[a-zA-Z0-9!#$%&'*+.^_`|~-]+";
const quotedParameter = String.raw`"(?:[\t \x21\x23-\x5b\x5d-\x7e\x80-\xff]|\\[\t \x20-\x7e\x80-\xff])*"`;
const mimePattern = new RegExp(
  "^" +
    mimeToken +
    "/" +
    mimeToken +
    "(?:[ \\t]*;[ \\t]*" +
    mimeToken +
    "=(?:" +
    mimeToken +
    "|" +
    quotedParameter +
    "))*$",
);
export function isValidMimeType(value: unknown) {
  return typeof value === "string" && !/[\x00-\x08\x0a-\x1f\x7f]/.test(value) && mimePattern.test(value);
}
export const FACTORY_TAGS = Object.freeze({
  createBdi: "bdi",
  createDiv: "div",
  createSpan: "span",
  createSection: "section",
  createArticle: "article",
  createNav: "nav",
  createHeader: "header",
  createFooter: "footer",
  createMain: "main",
  createAside: "aside",
  createFigure: "figure",
  createFigcaption: "figcaption",
  createParagraph: "p",
  createBlockquote: "blockquote",
  createPre: "pre",
  createListItem: "li",
  createTerm: "dt",
  createDescription: "dd",
  createTable: "table",
  createThead: "thead",
  createTbody: "tbody",
  createTfoot: "tfoot",
  createTr: "tr",
  createTh: "th",
  createTd: "td",
  createCaption: "caption",
  createColgroup: "colgroup",
  createCol: "col",
  createButton: "button",
  createInput: "input",
  createSelect: "select",
  createOption: "option",
  createOptgroup: "optgroup",
  createTextarea: "textarea",
  createLabel: "label",
  createFieldset: "fieldset",
  createLegend: "legend",
  createImage: "img",
  createVideo: "video",
  createAudio: "audio",
  createSource: "source",
  createPicture: "picture",
  createCanvas: "canvas",
  createAnchor: "a",
  createDetails: "details",
  createSummary: "summary",
  createDialog: "dialog",
  createHr: "hr",
  createBr: "br",
  createWbr: "wbr",
  createProgress: "progress",
  createMeter: "meter",
  createOutput: "output",
  createTime: "time",
  createData: "data",
  createRuby: "ruby",
  createRt: "rt",
  createRp: "rp",
} as const);
export function validateFactory(name: string, value?: unknown) {
  switch (name) {
    case "createTextNode":
      if (value !== undefined) requireString(value, name);
      return;
    case "createHeading":
      requireIntegerInRange(value, 1, 6, name);
      return;
    case "createFormatting":
      if (!(FORMATTING_TAGS as readonly string[]).includes(requireString(value, name))) throw error("INVALID_ARGUMENT", name);
      return;
    case "createList":
      if (!(LIST_TYPES as readonly string[]).includes(requireString(value, name))) throw error("INVALID_ARGUMENT", name);
      return;
    case "createStyle":
      return;
    default:
      if (typeof name !== "string" || !hasOwn(FACTORY_TAGS, name)) throw error("INVALID_ARGUMENT", "factory");
  }
}
export { SAFE_STYLE_PROPERTIES, canonicalizeStyleProperty } from "./style-property.ts";
export { scanCSSNetworkRisk, validStyle } from "./css.ts";

function eventMetadata<T extends string, K extends string>(type: T, kind: K) {
  return Object.freeze({ type, kind });
}
export const PUBLIC_EVENT_CATALOG = Object.freeze({
  onClick: eventMetadata("click", "mouse"),
  onDblClick: eventMetadata("dblclick", "mouse"),
  onMouseDown: eventMetadata("mousedown", "mouse"),
  onMouseUp: eventMetadata("mouseup", "mouse"),
  onMouseEnter: eventMetadata("mouseenter", "mouse"),
  onMouseLeave: eventMetadata("mouseleave", "mouse"),
  onMouseMove: eventMetadata("mousemove", "mouse"),
  onPointerDown: eventMetadata("pointerdown", "pointer"),
  onPointerUp: eventMetadata("pointerup", "pointer"),
  onPointerMove: eventMetadata("pointermove", "pointer"),
  onContextMenu: eventMetadata("contextmenu", "mouse"),
  onKeyDown: eventMetadata("keydown", "keyboard"),
  onKeyUp: eventMetadata("keyup", "keyboard"),
  onFocus: eventMetadata("focus", "focus"),
  onBlur: eventMetadata("blur", "focus"),
  onTouchStart: eventMetadata("touchstart", "touch"),
  onTouchEnd: eventMetadata("touchend", "touch"),
  onTouchMove: eventMetadata("touchmove", "touch"),
  onScroll: eventMetadata("scroll", "generic"),
  onChange: eventMetadata("change", "input"),
  onInput: eventMetadata("input", "input"),
});

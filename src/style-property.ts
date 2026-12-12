const words = (s: string) => Object.freeze(s.split(/\s+/));
export const SAFE_STYLE_PROPERTIES =
  words(`accent-color align-items align-self animation-delay animation-direction animation-duration
animation-fill-mode animation-iteration-count animation-name animation-timing-function appearance
aspect-ratio background-color block-size border-bottom-color border-bottom-left-radius
border-bottom-right-radius border-bottom-style border-bottom-width border-block-end-color
border-block-end-style border-block-end-width border-block-start-color border-block-start-style
border-block-start-width border-color border-end-end-radius border-end-start-radius
border-inline-end-color border-inline-end-style border-inline-end-width border-inline-start-color
border-inline-start-style border-inline-start-width border-left-color border-left-style border-left-width
border-radius border-right-color border-right-style border-right-width border-style
border-start-end-radius border-start-start-radius border-top-color border-top-left-radius
border-top-right-radius border-top-style border-top-width border-width bottom box-shadow caret-color
clip-path column-count column-gap color contain container-type cursor display flex-basis flex-direction
flex-grow flex-shrink flex-wrap font-family font-size font-style font-variant font-weight gap grid-column
grid-row grid-template-columns grid-template-rows height hyphens inline-size inset-block-end
inset-block-start inset-inline-end inset-inline-start isolation justify-content justify-self left
letter-spacing line-height margin-bottom margin-block-end margin-block-start margin-inline-end
margin-inline-start margin-left margin-right margin-top max-height max-block-size max-inline-size
max-width min-height min-block-size min-inline-size min-width mix-blend-mode object-fit object-position
opacity order outline-color outline-offset outline-style outline-width overflow overflow-wrap overflow-x
overflow-y padding-bottom padding-block-end padding-block-start padding-inline-end padding-inline-start
padding-left padding-right padding-top pointer-events position resize right row-gap scroll-behavior
scroll-margin-bottom scroll-margin-top scroll-padding-bottom scroll-padding-top text-align text-decoration
text-indent text-overflow text-transform top touch-action transform transition user-select vertical-align
visibility white-space width will-change word-break word-spacing z-index`);
const propertySet = new Set(SAFE_STYLE_PROPERTIES);
export type CanonicalStyleProperty = string & { readonly canonical: unique symbol };

export function canonicalProperty(v: unknown): CanonicalStyleProperty | undefined {
  if (typeof v !== "string" || !/^[a-z][a-zA-Z0-9-]*$/.test(v)) return undefined;
  const name = v.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
  return propertySet.has(name) ? name as CanonicalStyleProperty : undefined;
}
export const canonicalizeStyleProperty: (v: unknown) => string | undefined = canonicalProperty;

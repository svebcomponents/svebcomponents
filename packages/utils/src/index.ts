/**
 * A utility to convert camelCase to kebab-case
 */
export const kebabize = (str: string) =>
  str.replace(
    /[A-Z]+(?![a-z])|[A-Z]/g,
    ($, ofs) => (ofs ? "-" : "") + $.toLowerCase(),
  );

/**
 * A utility to assert whether an input string conforms to kebab-case formatting
 * Example:
 * kebab-case → true
 * word -> true
 * col-2 → true
 * heading2 → true
 * --css-variable → false
 * camelCase → false
 */
export const isKebabCase = (str: string) =>
  /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(str);

/**
 * A utility to convert kebab-case to camelCase
 */
export const camelizeKebabCase = (str: string) =>
  str.replace(/-./g, (x) => x[1]!.toUpperCase());

/**
 * ASCII subset of the HTML spec's PotentialCustomElementName grammar.
 *
 * @see https://html.spec.whatwg.org/multipage/custom-elements.html#valid-custom-element-name
 */
const potentialCustomElementNameRegex = /^[a-z][.0-9_a-z-]*-[.0-9_a-z-]*$/;

/**
 * Names that match the PotentialCustomElementName grammar (they contain a
 * hyphen) but are explicitly excluded from valid custom element names by the
 * HTML spec, since they are reserved for SVG/MathML.
 *
 * @see https://html.spec.whatwg.org/multipage/custom-elements.html#valid-custom-element-name
 */
const reservedCustomElementNames = new Set([
  "annotation-xml",
  "color-profile",
  "font-face",
  "font-face-src",
  "font-face-uri",
  "font-face-format",
  "font-face-name",
  "missing-glyph",
]);

/**
 * Cheap pre-check for whether a tag name could possibly be a custom element
 * name. Intended as a fast path before calling `isValidCustomElementTagName`,
 * which does the full (more expensive) validation.
 */
export const mayBeCustomElementTagName = (tagName: string) =>
  tagName.includes("-");

/**
 * Full validation of the HTML spec's PotentialCustomElementName grammar,
 * excluding the spec's reserved SVG/MathML names (e.g. `font-face`,
 * `annotation-xml`) that would otherwise match the "has a dash" grammar.
 *
 * @see https://html.spec.whatwg.org/multipage/custom-elements.html#valid-custom-element-name
 */
export const isValidCustomElementTagName = (tagName: string) =>
  potentialCustomElementNameRegex.test(tagName) &&
  !reservedCustomElementNames.has(tagName);

/**
 * The subset of a parsed Svelte `<script>` node needed to locate where its
 * content begins. Declared structurally so this module stays free of a
 * dependency on `svelte/compiler`'s AST types.
 */
export interface ScriptTagSpan {
  /** Offset of the opening `<` of the `<script>` tag. */
  start: number;
  /** The tag's attributes; only their end offsets matter here. */
  attributes: readonly { end: number }[];
}

/**
 * Returns the offset right after a `<script ...>` tag's closing `>` — the
 * position at which injected statements belong.
 *
 * The scan starts after the tag's last attribute rather than at the tag
 * itself, because an attribute value may contain a `>` of its own — Svelte's
 * `generics` attribute routinely does
 * (`generics="TData = DefaultDataPoint<'bar'>"`). Scanning from the tag would
 * stop inside that value and inject into the middle of the attribute,
 * producing a component that no longer parses.
 */
export const findScriptContentStart = (
  code: string,
  script: ScriptTagSpan,
): number => {
  const searchFrom = script.attributes.reduce(
    (furthest, attribute) => Math.max(furthest, attribute.end),
    script.start,
  );
  return code.indexOf(">", searchFrom) + 1;
};

/**
 * Event handler content attributes a browser compiles into inline script.
 * Covers the HTML spec's GlobalEventHandlers, WindowEventHandlers and
 * DocumentAndElementEventHandlers plus attributes added by the pointer, touch,
 * animation, transition, fullscreen, selection and SVG specs and common
 * vendor-prefixed ones. Names are lowercase without the leading "on".
 */
const INLINE_EVENT_HANDLER_NAMES: ReadonlySet<string> = new Set(
  (
    "abort activate afterprint animationcancel animationend animationiteration " +
    "animationstart appinstalled auxclick beforecopy beforecut beforeinput " +
    "beforeinstallprompt beforematch beforepaste beforeprint beforetoggle " +
    "beforeunload beforexrselect begin blur cancel canplay canplaythrough " +
    "change click close command contentvisibilityautostatechange contextlost " +
    "contextmenu contextrestored copy cuechange cut dblclick devicemotion " +
    "deviceorientation deviceorientationabsolute drag dragend dragenter " +
    "dragexit dragleave dragover dragstart drop durationchange emptied end " +
    "ended error focus focusin focusout formdata fullscreenchange " +
    "fullscreenerror gotpointercapture hashchange input invalid keydown " +
    "keypress keyup languagechange load loadeddata loadedmetadata loadend " +
    "loadstart lostpointercapture message messageerror mousedown mouseenter " +
    "mouseleave mousemove mouseout mouseover mouseup mousewheel offline " +
    "online orientationchange pagehide pagereveal pageshow pageswap paste " +
    "pause play playing pointercancel pointerdown pointerenter pointerleave " +
    "pointerlockchange pointerlockerror pointermove pointerout pointerover " +
    "pointerrawupdate pointerup popstate progress ratechange readystatechange " +
    "rejectionhandled repeat reset resize scroll scrollend scrollsnapchange " +
    "scrollsnapchanging search securitypolicyviolation seeked seeking select " +
    "selectionchange selectstart slotchange stalled storage submit suspend " +
    "timeupdate toggle touchcancel touchend touchmove touchstart " +
    "transitioncancel transitionend transitionrun transitionstart " +
    "unhandledrejection unload visibilitychange volumechange waiting " +
    "webkitanimationend webkitanimationiteration webkitanimationstart " +
    "webkitfullscreenchange webkitfullscreenerror webkittransitionend wheel zoom"
  ).split(" "),
);

/** Whether a browser would treat this attribute name as an inline listener. */
export const isInlineEventHandlerName = (name: string): boolean => {
  const lower = name.toLowerCase();
  return (
    lower.length > 2 &&
    lower.startsWith("on") &&
    INLINE_EVENT_HANDLER_NAMES.has(lower.slice(2))
  );
};

/**
 * Custom-element hosts can turn a string into executable markup or an
 * inline listener even after normal attribute escaping. Drop string values
 * for real event handler attributes (onclick, onload, ...), preserving
 * function listeners and ordinary props that merely start with "on" such as
 * `online`, `once` or `only`. Hosts still have to choose trusted prop names.
 */
export const isReservedHostProp = (name: string, value: unknown): boolean =>
  name === "__proto__" ||
  name === "constructor" ||
  name === "prototype" ||
  name === "innerHTML" ||
  name === "outerHTML" ||
  name === "dangerouslySetInnerHTML" ||
  (typeof value === "string" && isInlineEventHandlerName(name));

/** Keep the same host prop policy on both sides of hydration. */
export const filterHostProps = (props: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(props).filter(
      ([name, value]) => !isReservedHostProp(name, value),
    ),
  );

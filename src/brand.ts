/**
 * The app's name, in one place: the sidebar, the site pages and every page
 * title use this. Written all lowercase, as the address.
 */
export const APP_NAME = "readmyboard.com";

/** The name as a word, for sentences: "readmyboard watches…". All lowercase, like the logo. */
export const APP_NAME_SHORT = "readmyboard";

/** The logo's two parts: the name, and the ending (".com") shown faint. */
export const BRAND_PARTS = (() => {
  const dot = APP_NAME.lastIndexOf(".");
  return dot > 0 ? { name: APP_NAME.slice(0, dot), tld: APP_NAME.slice(dot) } : { name: APP_NAME, tld: "" };
})();

/**
 * The logo mark: the board in the camera's corner brackets. Same drawing as
 * app/icon.svg (the favicon); here the brackets take the text colour so they
 * show on either theme.
 */
export const BRAND_MARK_SVG =
  '<svg class="sh-mark" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<path d="M2 21V10a8 8 0 0 1 8-8h11M43 2h11a8 8 0 0 1 8 8v11M62 43v11a8 8 0 0 1-8 8H43M21 62H10a8 8 0 0 1-8-8V43" fill="none" stroke="currentColor" stroke-width="4"/>' +
  '<rect x="9" y="9" width="46" height="46" rx="6" fill="#f0d9b5"/>' +
  '<path d="M32 9h17a6 6 0 0 1 6 6v17H32zM9 32h23v23H15a6 6 0 0 1-6-6z" fill="#b58863"/>' +
  '<path d="M32 23v18M23 32h18" stroke="#2e1f17" stroke-width="3.5" stroke-linecap="round"/>' +
  "</svg>";

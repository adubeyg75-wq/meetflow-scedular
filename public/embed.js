/*!
 * meetflow-scedular embed widget
 *
 * Usage (inline):
 *   <script src="https://YOUR-APP/embed.js" data-workspace="meetflow-demo"
 *           data-event="discovery-call" async></script>
 *
 * Usage (popup button):
 *   <script src="https://YOUR-APP/embed.js" data-workspace="meetflow-demo"
 *           data-event="discovery-call" data-mode="popup"
 *           data-button-text="Book a call" async></script>
 *
 * Plain JavaScript, no framework, no external requests. The app origin is
 * taken from this script's own src, and only messages from that origin with
 * the exact expected shape are accepted. After a booking the page receives a
 * "meetflow:booked" window event with { bookingId } (no personal data).
 */
(function () {
  "use strict";

  var SOURCE = "meetflow-scedular";
  var MAX_HEIGHT = 10000;
  var SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  var script = document.currentScript;
  if (!script || !script.src) return;

  var appOrigin;
  try {
    appOrigin = new URL(script.src).origin;
  } catch {
    return;
  }

  var data = script.dataset || {};
  var workspace = data.workspace || "";
  var eventSlug = data.event || "";
  var mode = data.mode === "popup" ? "popup" : "inline";
  if (!SLUG.test(workspace) || !SLUG.test(eventSlug)) {
    if (window.console) console.error("[meetflow-scedular] data-workspace and data-event must be valid slugs.");
    return;
  }

  function keysOf(obj) {
    return Object.keys(obj).sort().join(",");
  }

  /** Mirrors parseEmbedMessage in src/lib/embed/protocol.ts. */
  function parseMessage(msg, origin) {
    if (!origin || origin !== appOrigin) return null;
    if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return null;
    if (msg.source !== SOURCE) return null;
    if (msg.type === "resize") {
      if (keysOf(msg) !== "height,source,type") return null;
      if (typeof msg.height !== "number" || !isFinite(msg.height)) return null;
      if (msg.height < 0 || msg.height > MAX_HEIGHT) return null;
      return { source: SOURCE, type: "resize", height: Math.ceil(msg.height) };
    }
    if (msg.type === "booked") {
      if (keysOf(msg) !== "bookingId,source,type") return null;
      if (typeof msg.bookingId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(msg.bookingId)) return null;
      return { source: SOURCE, type: "booked", bookingId: msg.bookingId };
    }
    return null;
  }

  var parentOrigin = "";
  try {
    parentOrigin = window.location.origin || "";
  } catch {
    parentOrigin = "";
  }

  var src =
    appOrigin +
    "/book/" +
    encodeURIComponent(workspace) +
    "/" +
    encodeURIComponent(eventSlug) +
    "?embed=1" +
    (parentOrigin && parentOrigin !== "null" ? "&parent=" + encodeURIComponent(parentOrigin) : "");

  function makeIframe(initialHeight) {
    var iframe = document.createElement("iframe");
    iframe.setAttribute("src", src);
    iframe.setAttribute("title", "Book a meeting");
    iframe.setAttribute("loading", "lazy");
    iframe.setAttribute("allow", "clipboard-write");
    iframe.style.width = "100%";
    iframe.style.border = "0";
    iframe.style.display = "block";
    iframe.style.height = initialHeight + "px";
    return iframe;
  }

  var frames = [];

  window.addEventListener("message", function (event) {
    var msg = parseMessage(event.data, event.origin);
    if (!msg) return;
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      if (frame.contentWindow !== event.source) continue;
      if (msg.type === "resize") {
        if (frame.getAttribute("data-mf-mode") === "inline") {
          frame.style.height = Math.max(200, msg.height) + "px";
        }
      } else if (msg.type === "booked") {
        var custom;
        try {
          custom = new CustomEvent("meetflow:booked", { detail: { bookingId: msg.bookingId } });
        } catch {
          custom = null;
        }
        if (custom) window.dispatchEvent(custom);
      }
    }
  });

  if (mode === "inline") {
    var container = document.createElement("div");
    container.setAttribute("class", "meetflow-scedular-inline");
    var inlineFrame = makeIframe(720);
    inlineFrame.setAttribute("data-mf-mode", "inline");
    container.appendChild(inlineFrame);
    script.parentNode.insertBefore(container, script.nextSibling);
    frames.push(inlineFrame);
    return;
  }

  // Popup mode: a button that opens the booking page in an overlay.
  var button = document.createElement("button");
  button.setAttribute("type", "button");
  button.setAttribute("class", "meetflow-scedular-button");
  button.textContent = (data.buttonText || "Book a meeting").slice(0, 60);
  button.style.cursor = "pointer";
  button.style.padding = "12px 20px";
  button.style.border = "0";
  button.style.borderRadius = "8px";
  button.style.background = /^#[0-9a-fA-F]{6}$/.test(data.buttonColor || "") ? data.buttonColor : "#2563eb";
  button.style.color = "#ffffff";
  button.style.font = "600 15px system-ui, sans-serif";

  var overlay = null;
  var lastFocus = null;

  function closePopup() {
    if (!overlay) return;
    for (var i = frames.length - 1; i >= 0; i--) {
      if (frames[i].getAttribute("data-mf-mode") === "popup") frames.splice(i, 1);
    }
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    document.removeEventListener("keydown", onKey);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function onKey(event) {
    if (event.key === "Escape") closePopup();
  }

  function openPopup() {
    if (overlay) return;
    lastFocus = document.activeElement;
    overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Book a meeting");
    overlay.style.position = "fixed";
    overlay.style.inset = "0";
    overlay.style.zIndex = "2147483000";
    overlay.style.background = "rgba(15, 23, 42, 0.6)";
    overlay.style.display = "flex";
    overlay.style.alignItems = "center";
    overlay.style.justifyContent = "center";
    overlay.style.padding = "16px";

    var panel = document.createElement("div");
    panel.style.position = "relative";
    panel.style.width = "100%";
    panel.style.maxWidth = "960px";
    panel.style.height = "90vh";
    panel.style.background = "#ffffff";
    panel.style.borderRadius = "12px";
    panel.style.overflow = "hidden";

    var close = document.createElement("button");
    close.setAttribute("type", "button");
    close.setAttribute("aria-label", "Close");
    close.textContent = "\u00d7";
    close.style.position = "absolute";
    close.style.top = "8px";
    close.style.right = "12px";
    close.style.zIndex = "1";
    close.style.border = "0";
    close.style.background = "transparent";
    close.style.fontSize = "28px";
    close.style.cursor = "pointer";
    close.addEventListener("click", closePopup);

    var popupFrame = makeIframe(0);
    popupFrame.setAttribute("data-mf-mode", "popup");
    popupFrame.style.height = "100%";

    panel.appendChild(close);
    panel.appendChild(popupFrame);
    overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) closePopup();
    });
    document.body.appendChild(overlay);
    document.addEventListener("keydown", onKey);
    frames.push(popupFrame);
    if (close.focus) close.focus();
  }

  button.addEventListener("click", openPopup);
  script.parentNode.insertBefore(button, script.nextSibling);
})();

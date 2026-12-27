"use client";

import { useEffect } from "react";
import { buildBookedMessage, buildResizeMessage } from "@/lib/embed/protocol";

/**
 * Runs only inside the /embed.js iframe. Sends the page height to the parent
 * page, and optionally a one-time "booked" event (booking id only).
 * Messages go only to the validated parent origin, never to "*".
 */
export function EmbedBridge({
  parentOrigin,
  bookedBookingId,
}: {
  parentOrigin: string | null;
  bookedBookingId?: string;
}) {
  useEffect(() => {
    if (!parentOrigin || window.parent === window) return;
    const target = window.parent;
    let lastHeight = -1;

    const send = () => {
      const height = Math.ceil(document.documentElement.scrollHeight);
      if (height === lastHeight) return;
      lastHeight = height;
      target.postMessage(buildResizeMessage(height), parentOrigin);
    };

    send();
    const observer = new ResizeObserver(send);
    observer.observe(document.body);
    if (bookedBookingId) {
      target.postMessage(buildBookedMessage(bookedBookingId), parentOrigin);
    }
    return () => observer.disconnect();
  }, [parentOrigin, bookedBookingId]);

  return null;
}

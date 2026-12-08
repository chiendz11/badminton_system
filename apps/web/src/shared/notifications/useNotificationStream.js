import { useContext, useEffect, useRef, useState } from "react";
import { SessionContext } from "../session/SessionContext.jsx";
import {
  notificationStreamStatus,
  setNotificationSessionUpdater,
  subscribeNotificationStream,
} from "./notificationStream.js";

const hasToken = () => Boolean(window.__BADMINTON_SESSION__?.accessToken);

/**
 * Live notification events for the signed-in user.
 * `status` is "idle" | "connecting" | "connected" | "disconnected" | "unauthorized";
 * callers fall back to polling whenever it is not "connected".
 */
export function useNotificationStream({ enabled = true, onCreated, onReadState, onDeleted } = {}) {
  const { updateSession } = useContext(SessionContext) || {};
  const handlers = useRef({ onCreated, onReadState, onDeleted });
  handlers.current = { onCreated, onReadState, onDeleted };
  const active = enabled && hasToken();
  const [status, setStatus] = useState(() => (active ? notificationStreamStatus() : "idle"));

  useEffect(() => {
    if (updateSession) setNotificationSessionUpdater(updateSession);
  }, [updateSession]);

  useEffect(() => {
    if (!active) {
      setStatus("idle");
      return undefined;
    }
    return subscribeNotificationStream({
      onStatus: setStatus,
      onCreated: (event) => handlers.current.onCreated?.(event),
      onReadState: (event) => handlers.current.onReadState?.(event),
      // `{ids}` deleted in another tab or device: drop them from lists and toasts.
      onDeleted: (event) => handlers.current.onDeleted?.(event),
    });
  }, [active]);

  return { status, connected: status === "connected" };
}

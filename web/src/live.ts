// Server-sent events: session updates and project payloads stream into the store.
import { loadProjects } from "./api";
import { connected, mergeSessions, now, setProjects } from "./store";
import type { Payload, Session } from "./types";

export function connectLive() {
  const es = new EventSource("/events");
  let lost = false;
  // The stream sends sessions on connect but projects only when they change, so ask for them after a gap.
  es.onopen = () => { connected.value = true; if (lost) loadProjects(); lost = false; };
  es.onerror = () => { connected.value = false; lost = true; };
  es.addEventListener("sessions", (e) => mergeSessions(JSON.parse((e as MessageEvent).data) as Session[]));
  es.addEventListener("projects", (e) => setProjects(JSON.parse((e as MessageEvent).data) as Payload));
  setInterval(() => { now.value = Date.now(); }, 5000);
}

// Server-sent events: session updates and project payloads stream into the store.
import { connected, mergeSessions, now, setProjects } from "./store";
import type { Payload, Session } from "./types";

export function connectLive() {
  const es = new EventSource("/events");
  es.onopen = () => { connected.value = true; };
  es.onerror = () => { connected.value = false; };
  es.addEventListener("sessions", (e) => mergeSessions(JSON.parse((e as MessageEvent).data) as Session[]));
  es.addEventListener("projects", (e) => setProjects(JSON.parse((e as MessageEvent).data) as Payload));
  setInterval(() => { now.value = Date.now(); }, 5000);
}

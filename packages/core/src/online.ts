import { useEffect, useState } from "react";
import { fetch } from "@tauri-apps/plugin-http";

export const API_BASE: string =
  (import.meta as any).env?.VITE_API_BASE ?? "https://api.ikeeperp.com/api";

async function ping(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    await fetch(API_BASE, { method: "GET", signal: ctrl.signal });
    clearTimeout(t);
    return true; // koi bhi response = server reachable
  } catch {
    return false;
  }
}

export function useOnline(intervalMs = 15000): boolean {
  const [online, setOnline] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const ok = navigator.onLine ? await ping() : false;
      if (alive) setOnline(ok);
    };
    check();
    const id = setInterval(check, intervalMs);
    const on = () => check();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, [intervalMs]);
  return online;
}

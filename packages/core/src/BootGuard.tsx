import { useEffect, useState, type ReactNode } from "react";
import { startupGuard, type GuardResult } from "./updater";

export default function BootGuard({ children }: { children: ReactNode }) {
  const [res, setRes] = useState<GuardResult | null>(null);
  const [shown, setShown] = useState(true);

  useEffect(() => {
    startupGuard().then(setRes).catch((e) => setRes({ rolledBack: false, error: String(e) }));
  }, []);

  if (!res) return null;
  return (
    <>
      {shown && (res.rolledBack || res.error) && (
        <div className="flex items-center justify-between bg-amber-100 px-4 py-2 text-sm text-amber-900">
          <span>
            {res.rolledBack
              ? `Update ${res.version} fail hui - data purane backup se restore kar diya gaya. Ye version skip hoga.`
              : `Update check/restore error: ${res.error}`}
          </span>
          <button className="underline" onClick={() => setShown(false)}>Dismiss</button>
        </div>
      )}
      {children}
    </>
  );
}

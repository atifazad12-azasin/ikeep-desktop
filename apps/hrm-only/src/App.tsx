import { AppShell, canAccess } from "@ikeep/core";
import { HRM_NAV, HrmApp } from "@ikeep/hrm-ui";

export default function App() {
  return (
    <AppShell title="iKeep HRM" nav={(s) => HRM_NAV.filter((i) => canAccess(s, "hrm"))}>
      {(sync, _session, page) => <HrmApp page={page} tick={sync.lastSync} onChanged={() => sync.syncNow()} />}
    </AppShell>
  );
}

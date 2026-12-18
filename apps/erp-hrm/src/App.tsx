import { AppShell, canAccess } from "@ikeep/core";
import { ErpApp, erpNav } from "@ikeep/erp-ui";
import { HRM_NAV, HrmApp } from "@ikeep/hrm-ui";

const tabOf = (id: string) => id.split(":")[0]; // "hrm:attendance" -> "hrm" (role access is per module)

export default function App() {
  return (
    <AppShell title="iKeep ERP+HRM" nav={(s) => erpNav(HRM_NAV).filter((i) => canAccess(s, tabOf(i.id)))}>
      {(sync, _session, page, go) => (
        <ErpApp
          sync={sync} page={page} go={go}
          extra={(p) => (p.startsWith("hrm:") ? <HrmApp page={p} tick={sync.lastSync} onChanged={() => sync.syncNow()} /> : undefined)}
        />
      )}
    </AppShell>
  );
}

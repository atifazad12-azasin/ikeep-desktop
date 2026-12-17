import { AppShell, canAccess } from "@ikeep/core";
import { ErpApp } from "@ikeep/erp-ui";
import { HrmApp } from "@ikeep/hrm-ui";

export default function App() {
  return (
    <AppShell title="iKeep ERP+HRM">
      {(sync, session) => (
        <ErpApp
          sync={sync}
          allow={(t) => canAccess(session, t)}
          extraTabs={[{ id: "hrm", label: "HRM", render: () => <HrmApp tick={sync.lastSync} onChanged={() => sync.syncNow()} /> }]}
        />
      )}
    </AppShell>
  );
}

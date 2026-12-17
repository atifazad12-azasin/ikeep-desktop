import { AppShell } from "@ikeep/core";
import { HrmApp } from "@ikeep/hrm-ui";

export default function App() {
  return (
    <AppShell title="iKeep HRM">
      {(sync) => <HrmApp tick={sync.lastSync} onChanged={() => sync.syncNow()} />}
    </AppShell>
  );
}

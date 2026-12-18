import { AppShell, canAccess } from "@ikeep/core";
import { ErpApp, erpNav } from "@ikeep/erp-ui";

export default function App() {
  return (
    <AppShell title="iKeep ERP" nav={(s) => erpNav().filter((i) => canAccess(s, i.id))}>
      {(sync, _session, page, go) => <ErpApp sync={sync} page={page} go={go} />}
    </AppShell>
  );
}

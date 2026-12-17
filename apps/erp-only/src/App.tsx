import { AppShell, canAccess } from "@ikeep/core";
import { ErpApp } from "@ikeep/erp-ui";

export default function App() {
  return <AppShell title="iKeep ERP">{(sync, session) => <ErpApp sync={sync} allow={(t) => canAccess(session, t)} />}</AppShell>;
}

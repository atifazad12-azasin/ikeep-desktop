import type { ReactNode } from "react";
import { Boxes, Contact, LayoutDashboard, Package, PackageSearch, RefreshCw, ShoppingCart, Truck, Wallet } from "lucide-react";
import { STANDALONE, type NavItem, type useSync } from "@ikeep/core";
import DashboardPage from "./DashboardPage";
import SalesPage from "./SalesPage";
import PurchasesPage from "./PurchasesPage";
import ReceiptsPage from "./ReceiptsPage";
import MastersPage from "./MastersPage";
import RecordsPage from "./RecordsPage";
import SyncPage from "./SyncPage";

// Sidebar for the ERP part. `extra` (e.g. HRM pages) is inserted before the System group.
export function erpNav(extra: NavItem[] = []): NavItem[] {
  return [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, group: "Main" },
    { id: "sales", label: "Sales", icon: ShoppingCart, group: "Transactions" },
    { id: "purchases", label: "Purchases", icon: PackageSearch, group: "Transactions" },
    { id: "receipts", label: "Receipts & Payments", icon: Wallet, group: "Transactions" },
    ...(STANDALONE
      ? [{ id: "masters", label: "Masters", icon: Boxes, group: "Data" }]
      : [
          { id: "customers", label: "Customers", icon: Contact, group: "Data" },
          { id: "suppliers", label: "Suppliers", icon: Truck, group: "Data" },
          { id: "products", label: "Products", icon: Package, group: "Data" },
        ]),
    ...extra,
    { id: "home", label: "Sync Status", icon: RefreshCw, group: "System" },
  ];
}

// Renders the page chosen in the sidebar. `extra(page)` renders pages that belong to other modules.
export default function ErpApp({ sync, page, go, extra }: {
  sync: ReturnType<typeof useSync>; page: string; go: (id: string) => void; extra?: (page: string) => ReactNode | undefined;
}) {
  const tick = sync.lastSync;
  switch (page) {
    case "dashboard": return <DashboardPage sync={sync} go={go} />;
    case "sales": return <SalesPage tick={tick} />;
    case "purchases": return <PurchasesPage tick={tick} />;
    case "receipts": return <ReceiptsPage tick={tick} />;
    case "masters": return <MastersPage />;
    case "customers": case "suppliers": case "products": return <RecordsPage entity={page} tick={tick} />;
    case "home": return <SyncPage sync={sync} />;
    default: return <>{extra?.(page) ?? null}</>;
  }
}

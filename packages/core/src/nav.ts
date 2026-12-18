import type { LucideIcon } from "lucide-react";

// One sidebar entry. `id` is what AppShell hands back to the app as the current page.
export interface NavItem { id: string; label: string; icon: LucideIcon; group?: string }

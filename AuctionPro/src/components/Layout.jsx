import { Link, useRouterState } from "@tanstack/react-router";
import { Gavel, LayoutDashboard, ListOrdered, LogOut, Shield, Users2 } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV = [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { to: "/rooms", label: "Auctions", icon: ListOrdered },
    { to: "/players", label: "Players", icon: Users2 },
];

export function AppShell({ children }) {
    const { user, logout } = useAuth();
    const pathname = useRouterState({ select: (s) => s.location.pathname });
    const isAdmin = user?.role === "admin" || user?.role === "GLOBAL_SUPER_ADMIN";

    return (
        <div className="min-h-screen arena-bg">
            <header className="sticky top-0 z-40 border-b border-border/60 glass shadow-[0_8px_32px_hsl(222_70%_2%/0.22)]">
                <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-6 px-4 sm:px-6">
                    <Link to="/dashboard" className="flex items-center gap-2">
                        <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/15 ring-1 ring-primary/35 shadow-[0_0_24px_hsl(var(--primary)/0.16)]">
                            <Gavel className="h-[17px] w-[17px] text-primary" strokeWidth={2.5} />
                        </span>
                        <span className="hidden font-heading text-[14px] font-bold tracking-tight sm:block">
                            AUCTION<span className="gold-text">PRO</span>
                            <span className="ml-2 align-middle text-[8px] font-semibold tracking-[0.2em] text-muted-foreground">ARENA CONTROL</span>
                        </span>
                    </Link>

                    <nav className="flex items-center gap-1">
                        {NAV.map(({ to, label, icon: Icon }) => (
                            <Link
                                key={to}
                                to={to}
                                className={cn(
                                    "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition",
                                    pathname.startsWith(to) ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
                                )}
                            >
                                <Icon className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">{label}</span>
                            </Link>
                        ))}
                        {isAdmin && (
                            <Link
                                to={user?.role === "GLOBAL_SUPER_ADMIN" ? "/admin/rooms" : "/admin"}
                                className={cn(
                                    "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition",
                                    pathname.startsWith("/admin") ? "bg-accent/15 text-accent" : "text-muted-foreground hover:text-accent",
                                )}
                            >
                                <Shield className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">{user?.role === "GLOBAL_SUPER_ADMIN" ? "Super Admin" : "Admin"}</span>
                            </Link>
                        )}
                    </nav>

                    <div className="ml-auto flex items-center gap-3">
                        <span className="hidden text-xs text-muted-foreground md:block">{user?.full_name || user?.email}</span>
                        <Button variant="ghost" size="sm" className="gap-1.5 text-xs text-muted-foreground" onClick={() => logout()}>
                            <LogOut className="h-3.5 w-3.5" /> Sign out
                        </Button>
                    </div>
                </div>
            </header>
            <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
        </div>
    );
}
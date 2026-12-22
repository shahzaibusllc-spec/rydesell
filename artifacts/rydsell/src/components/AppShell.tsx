import React from "react";
import { Link, useLocation } from "wouter";
import { Show, useClerk, useUser } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import {
  Globe,
  Home,
  LayoutDashboard,
  LogOut,
  Mic,
  Shield,
  User,
} from "lucide-react";
import { apiFetch, type MeResponse } from "@/lib/api";
import { openCookieSettings } from "@/lib/tracking";

interface AppShellProps {
  children: React.ReactNode;
  darkMode?: boolean;
  countryCode: string;
  onCountryChange: (code: string) => void;
  onStartIntake: () => void;
  startingIntake?: boolean;
}

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export function AppShell({
  children,
  darkMode = false,
  countryCode,
  onCountryChange,
  onStartIntake,
  startingIntake = false,
}: AppShellProps) {
  const [location] = useLocation();
  const { signOut } = useClerk();
  const { user } = useUser();

  const { data: me } = useQuery<MeResponse>({
    queryKey: ["me"],
    queryFn: () => apiFetch<MeResponse>("/me"),
    staleTime: 30_000,
  });

  const isStaff = Boolean(me?.isStaff);

  return (
    <div
      className={`min-h-[100dvh] w-full pb-20 transition-colors duration-300 md:pb-0 ${
        darkMode ? "bg-[#0B0C0F] text-white" : "bg-[#F6F5F2] text-[#0B0C0F]"
      }`}
    >
      {/* Top Bar */}
      <header
        className={`sticky top-0 z-40 border-b backdrop-blur-md transition-colors ${
          darkMode
            ? "border-white/10 bg-[#0B0C0F]/85 text-white"
            : "border-black/[0.06] bg-[#F6F5F2]/90 text-[#0B0C0F]"
        }`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="RydeSell" className="h-8 w-8 rounded-lg" />
            <div className="flex flex-col leading-none">
              <span className="rydsell-display text-base font-bold tracking-tight">
                RydeSell
              </span>
              <span
                className={`text-[10px] font-medium uppercase tracking-wider ${
                  darkMode ? "text-white/50" : "text-[#5C606B]"
                }`}
              >
                Car-Selling Assistant
              </span>
            </div>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden items-center gap-1 rounded-full border border-current/10 p-1 md:flex">
            <Link
              href="/"
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                location === "/"
                  ? darkMode
                    ? "bg-white text-[#0B0C0F]"
                    : "bg-[#0B0C0F] text-white"
                  : darkMode
                    ? "text-white/70 hover:text-white"
                    : "text-[#5C606B] hover:text-[#0B0C0F]"
              }`}
            >
              Overview
            </Link>
            <button
              type="button"
              onClick={onStartIntake}
              disabled={startingIntake}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                location.startsWith("/intake")
                  ? darkMode
                    ? "bg-white text-[#0B0C0F]"
                    : "bg-[#0B0C0F] text-white"
                  : darkMode
                    ? "text-white/70 hover:text-white"
                    : "text-[#5C606B] hover:text-[#0B0C0F]"
              }`}
            >
              Sell My Car
            </button>
            <Link
              href="/dashboard"
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                location === "/dashboard"
                  ? darkMode
                    ? "bg-white text-[#0B0C0F]"
                    : "bg-[#0B0C0F] text-white"
                  : darkMode
                    ? "text-white/70 hover:text-white"
                    : "text-[#5C606B] hover:text-[#0B0C0F]"
              }`}
            >
              Dashboard
            </Link>
            {isStaff && (
              <Link
                href="/admin"
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  location === "/admin"
                    ? "bg-[#E85D2A] text-white"
                    : darkMode
                      ? "text-white/70 hover:text-white"
                      : "text-[#5C606B] hover:text-[#0B0C0F]"
                }`}
              >
                Admin
              </Link>
            )}
          </nav>

          {/* Right controls */}
          <div className="flex items-center gap-2">
            <div
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                darkMode
                  ? "border-white/15 bg-white/5 text-white/85"
                  : "border-black/10 bg-white text-[#0B0C0F]"
              }`}
            >
              <Globe className="h-3 w-3 opacity-70" />
              <select
                value={countryCode}
                onChange={(e) => onCountryChange(e.target.value)}
                aria-label="Market country"
                className="bg-transparent focus:outline-none"
              >
                <option value="US" className="text-black">US Market</option>
                <option value="UK" className="text-black">UK Market</option>
                <option value="CA" className="text-black">CA Market</option>
                <option value="AU" className="text-black">AU Market</option>
              </select>
            </div>

            <Show when="signed-out">
              <Link
                href="/sign-in"
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  darkMode
                    ? "bg-white/10 text-white hover:bg-white/15"
                    : "bg-[#0B0C0F] text-white hover:bg-[#23252C]"
                }`}
              >
                Sign In
              </Link>
            </Show>

            <Show when="signed-in">
              <div className="flex items-center gap-1.5">
                <Link
                  href="/dashboard"
                  className={`hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold sm:inline-flex ${
                    darkMode ? "bg-white/10 text-white" : "bg-white text-[#0B0C0F] shadow-xs"
                  }`}
                >
                  <User className="h-3.5 w-3.5 text-[#E85D2A]" />
                  <span className="max-w-[110px] truncate">
                    {user?.firstName || user?.primaryEmailAddress?.emailAddress?.split("@")[0] || "Account"}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => signOut({ redirectUrl: basePath || "/" })}
                  aria-label="Sign out"
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                    darkMode
                      ? "bg-white/10 text-white/80 hover:bg-white/20"
                      : "bg-black/5 text-[#0B0C0F] hover:bg-black/10"
                  }`}
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </Show>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div>{children}</div>

      {/* Mobile-First Bottom Tab Navigation */}
      <nav
        className={`fixed inset-x-0 bottom-0 z-40 border-t backdrop-blur-lg md:hidden ${
          darkMode
            ? "border-white/10 bg-[#0B0C0F]/95 text-white"
            : "border-black/[0.08] bg-white/95 text-[#0B0C0F]"
        }`}
      >
        <div
          className={`mx-auto grid max-w-md ${
            isStaff ? "grid-cols-4" : "grid-cols-3"
          } px-2 py-2`}
        >
          <Link
            href="/"
            className={`flex flex-col items-center gap-1 rounded-xl py-1 text-[10px] font-semibold ${
              location === "/"
                ? "text-[#E85D2A]"
                : darkMode
                  ? "text-white/60"
                  : "text-[#5C606B]"
            }`}
          >
            <Home className="h-5 w-5" />
            <span>Home</span>
          </Link>

          <button
            type="button"
            onClick={onStartIntake}
            disabled={startingIntake}
            className={`flex flex-col items-center gap-1 rounded-xl py-1 text-[10px] font-semibold ${
              location.startsWith("/intake")
                ? "text-[#E85D2A]"
                : darkMode
                  ? "text-white/60"
                  : "text-[#5C606B]"
            }`}
          >
            <Mic className="h-5 w-5" />
            <span>Sell Car</span>
          </button>

          <Link
            href="/dashboard"
            className={`flex flex-col items-center gap-1 rounded-xl py-1 text-[10px] font-semibold ${
              location === "/dashboard"
                ? "text-[#E85D2A]"
                : darkMode
                  ? "text-white/60"
                  : "text-[#5C606B]"
            }`}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span>Dashboard</span>
          </Link>

          {isStaff && (
            <Link
              href="/admin"
              className={`flex flex-col items-center gap-1 rounded-xl py-1 text-[10px] font-semibold ${
                location === "/admin"
                  ? "text-[#E85D2A]"
                  : darkMode
                    ? "text-white/60"
                    : "text-[#5C606B]"
              }`}
            >
              <Shield className="h-5 w-5" />
              <span>Admin</span>
            </Link>
          )}
        </div>
      </nav>

      <footer
        className={`border-t px-4 py-6 pb-28 text-xs sm:px-6 md:pb-6 ${
          darkMode
            ? "border-white/10 bg-[#0B0C0F] text-white/60"
            : "border-black/[0.08] bg-[#F6F5F2] text-[#5C606B]"
        }`}
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p>
            <span className={darkMode ? "font-bold text-white" : "font-bold text-[#0B0C0F]"}>
              RydeSell
            </span>{" "}
            · Private-sale preparation, always your decision.
          </p>
          <nav aria-label="Legal and cookie settings" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <Link href="/privacy" className="font-medium hover:text-[#E85D2A]">
              Privacy Policy
            </Link>
            <Link href="/terms" className="font-medium hover:text-[#E85D2A]">
              Terms of Service
            </Link>
            <button
              type="button"
              onClick={openCookieSettings}
              className="font-medium hover:text-[#E85D2A]"
            >
              Cookie Settings
            </button>
          </nav>
        </div>
      </footer>
    </div>
  );
}

import { type ReactNode, useEffect, useRef, useState } from "react";
import { ClerkProvider, SignIn, SignUp, useClerk } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Route, Switch, useLocation, Router as WouterRouter } from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppShell } from "@/components/AppShell";
import { HomePage } from "@/pages/HomePage";
import { IntakePage } from "@/pages/IntakePage";
import { DashboardPage } from "@/pages/DashboardPage";
import { AdminPage } from "@/pages/AdminPage";
import { PublicSharePage } from "@/pages/PublicSharePage";
import { PrivacyPolicyPage } from "@/pages/PrivacyPolicyPage";
import { TermsOfServicePage } from "@/pages/TermsOfServicePage";
import { CookieConsentBanner } from "@/components/CookieConsentBanner";
import NotFound from "@/pages/not-found";
import { apiFetch, type SubmissionBundle } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import {
  initializeTracking,
  setTrackingCountryCode,
  trackPageView,
} from "@/lib/tracking";

const queryClient = new QueryClient();

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "#0B0C0F",
    colorForeground: "#0B0C0F",
    colorMutedForeground: "#5C606B",
    colorDanger: "#DC2626",
    colorBackground: "#FFFFFF",
    colorInput: "#F6F5F2",
    colorInputForeground: "#0B0C0F",
    colorNeutral: "#0B0C0F",
    fontFamily: "'Plus Jakarta Sans', -apple-system, sans-serif",
    borderRadius: "0.875rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-white rounded-3xl shadow-xl border border-black/5 w-[440px] max-w-full overflow-hidden",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-[#0B0C0F] font-bold text-xl",
    headerSubtitle: "text-[#5C606B] text-sm",
    socialButtonsBlockButtonText: "text-[#0B0C0F] font-semibold",
    formFieldLabel: "text-[#0B0C0F] font-semibold text-xs",
    footerActionLink: "text-[#E85D2A] font-semibold",
    footerActionText: "text-[#5C606B]",
    dividerText: "text-[#5C606B] text-xs",
    identityPreviewEditButton: "text-[#E85D2A]",
    formFieldSuccessText: "text-emerald-700",
    alertText: "text-red-700",
    logoBox: "h-10",
    logoImage: "h-10 w-10 rounded-xl",
    socialButtonsBlockButton: "border border-black/10 bg-[#F6F5F2] hover:bg-[#EFEDE8]",
    formButtonPrimary: "bg-[#0B0C0F] hover:bg-[#23252C] text-white font-semibold rounded-xl",
    formFieldInput: "bg-[#F6F5F2] border border-black/10 rounded-xl text-[#0B0C0F]",
    footerAction: "text-xs",
    dividerLine: "bg-black/10",
    alert: "bg-red-50 border border-red-200 rounded-xl",
    otpCodeFieldInput: "bg-[#F6F5F2] border border-black/15 rounded-xl text-[#0B0C0F]",
    formFieldRow: "gap-2",
    main: "gap-4",
  },
};

function SignInPage() {
  return (
    <div className="flex min-h-[85dvh] items-center justify-center px-4 py-10">
      <SignIn
        routing="path"
        path={`${basePath}/sign-in`}
        signUpUrl={`${basePath}/sign-up`}
      />
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-[85dvh] items-center justify-center px-4 py-10">
      <SignUp
        routing="path"
        path={`${basePath}/sign-up`}
        signInUrl={`${basePath}/sign-in`}
      />
    </div>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    return addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
  }, [addListener, qc]);

  return null;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function RydSellRoutes() {
  const [location, setLocation] = useLocation();
  const [countryCode, setCountryCode] = useState("US");
  const [darkStage, setDarkStage] = useState(false);
  const [startingIntake, setStartingIntake] = useState(false);

  useEffect(() => {
    setTrackingCountryCode(countryCode);
  }, [countryCode]);

  useEffect(() => {
    void initializeTracking().then(() => trackPageView(window.location.pathname));
  }, []);

  useEffect(() => {
    trackPageView(location);
  }, [location]);

  const handleStartIntake = async () => {
    if (startingIntake) return;
    setStartingIntake(true);
    try {
      const bundle = await apiFetch<SubmissionBundle>("/submissions", {
        method: "POST",
        body: JSON.stringify({ countryCode }),
      });
      trackEvent("intake_started", { country_code: countryCode });
      setLocation(`/intake/${bundle.submission.id}`);
    } finally {
      setStartingIntake(false);
    }
  };

  return (
    <AppShell
      darkMode={darkStage}
      countryCode={countryCode}
      onCountryChange={setCountryCode}
      onStartIntake={handleStartIntake}
      startingIntake={startingIntake}
    >
      <RoutedErrorBoundary>
        <Switch>
          <Route path="/">
            {() => (
              <HomePage
                countryCode={countryCode}
                onStartIntake={handleStartIntake}
                startingIntake={startingIntake}
              />
            )}
          </Route>
          <Route path="/intake/:id">
            {() => <IntakePage onDarkStageChange={setDarkStage} />}
          </Route>
          <Route path="/dashboard">
            {() => (
              <DashboardPage
                onStartIntake={handleStartIntake}
                startingIntake={startingIntake}
              />
            )}
          </Route>
          <Route path="/car/:slug" component={PublicSharePage} />
          <Route path="/privacy" component={PrivacyPolicyPage} />
          <Route path="/terms" component={TermsOfServicePage} />
          <Route path="/admin" component={AdminPage} />
          <Route path="/sign-in/*?" component={SignInPage} />
          <Route path="/sign-up/*?" component={SignUpPage} />
          <Route component={NotFound} />
        </Switch>
      </RoutedErrorBoundary>
      <CookieConsentBanner />
    </AppShell>
  );
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: {
          start: {
            title: "Sign in to RydeSell",
            subtitle: "Access your vehicles, playbooks, and private downloads",
          },
        },
        signUp: {
          start: {
            title: "Create your RydeSell account",
            subtitle: "Save your car-selling strategy securely across devices",
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <TooltipProvider>
          <RydSellRoutes />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;

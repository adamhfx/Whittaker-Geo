"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { parsePageRoute, routeHref, type AppRoute } from "@/lib/routes";
import { safeReturnPath } from "@/lib/auth-helpers";
import { subscriptionDisplayStatus, type SubscriptionSummary } from "@/lib/billing-helpers";
import AccountSettings from "./AccountSettings";
import LoadingSpinner from "./LoadingSpinner";
import { HelpDialog } from "./HelpDialog";
import { LiveCalculation, WorkbookOutputs, type LiveCalculationSnapshot } from "./LiveCalculation";
import { InputFeedback } from "./InputFeedback";
import { CalculatorPlayReference } from "./CalculatorPlayReference";
import { ModelUpdateNotice } from "./ModelUpdateNotice";
import "./model-editor.css";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Download,
  FlaskConical,
  FolderOpen,
  Gauge,
  History,
  LogOut,
  Plus,
  Pencil,
  Save,
  ShieldCheck,
  Settings,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { initialInputs, validateInputs } from "@/lib/validation";
import type {
  Calculation,
  Field,
  FieldReferenceTable,
  InputValues,
  Manifest,
  Run,
  Result,
} from "@/lib/types";
import { previewApproval, previewManifest } from "./preview/manifest";
import SalesPage from "./SalesPage";
import AdminModels from "./AdminModels";
import { changeInput, inputOptions, isFluidUnit, optionLabel } from "@/lib/input-options";
import { typeWellCurve } from "@/lib/type-well-curve";
import { isLiveCalculationResult } from "@/lib/live-calculation";
import {
  buildWorksheetInputSections,
  calculatorInputViewFromStorage,
  CALCULATOR_INPUT_VIEW_STORAGE_KEY,
  type CalculatorInputView,
} from "@/lib/calculator-input-view";
import {
  formatInputNumber,
  inputPrecisionHint,
  parseInputNumber,
  usesGroupedInputFormat,
} from "@/lib/input-number-format";
type CatalogItem = {
  id: string;
  name: string;
  description: string;
  current_version: string;
};
type Workspace = {
  user: { email: string; name?: string | null; avatarUrl?: string | null; isAdmin?: boolean };
  canWrite: boolean;
  billingEnabled: boolean;
  savedRunsEnabled: boolean;
  subscription: SubscriptionSummary | null;
  calculations: Calculation[];
  calculators: CatalogItem[];
};
type View = "overview" | "saved" | "catalog" | "editor" | "results" | "billing" | "models" | "settings";
type SessionDraft = { name: string; inputs: InputValues; version: string; revision?: number; group?: string };
function isSessionDraft(value: unknown): value is SessionDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const draft = value as Partial<SessionDraft>;
  return typeof draft.name === "string" && typeof draft.version === "string" && draft.version.length > 0 &&
    !!draft.inputs && typeof draft.inputs === "object" && !Array.isArray(draft.inputs) &&
    Object.values(draft.inputs).every((item) => item === null || typeof item === "string" || typeof item === "number") &&
    (draft.revision === undefined || typeof draft.revision === "number");
}
const usd = (v: number) =>
  new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
    currencyDisplay: "code",
  }).format(v);
const when = (v: string) =>
  new Date(v).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const INPUT_SECTION_LABELS: Record<string, string> = {
  reservoir: "Reservoir",
  schedule: "Schedule",
  costs: "Drilling",
  facilities: "Facilities",
  opex: "Opex & prices",
  fiscal: "Fiscal terms",
};
function Brand({ href = "/", onNavigate }: { href?: string; onNavigate?: () => void }) {
  return (
    <div className="brand">
      <a className="brand-link" href={href} aria-label={href === "/" ? "Whittaker Geo home" : "Whittaker Geo overview"} onClick={(event) => {
        if (onNavigate && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
          event.preventDefault();
          onNavigate();
        }
      }}>
      <img
        className="logo-full"
        src="/whittaker-geo-logo.svg"
        alt="Whittaker Geo"
        width="2101"
        height="360"
      />
      <img
        className="logo-compact"
        src="/whittaker-geo-icon.svg"
        alt="Whittaker Geo"
        width="1200"
        height="1200"
      />
      </a>
    </div>
  );
}

export default function App({ preview = false }: { preview?: boolean }) {
  const [entry, setEntry] = useState<"sales" | "signin" | "workspace">("sales");
  const [showPlans, setShowPlans] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<"month" | "year" | null>(
    null,
  );
  useEffect(() => {
    if (entry === "sales" && window.location.hash === "#plans") return;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [entry]);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const [routeLoading, setRouteLoading] = useState(true);
  const [routeError, setRouteError] = useState("");
  const [draftKey, setDraftKey] = useState("");
  const loadedEntity = useRef("");
  const inputPanelRef = useRef<HTMLElement>(null);
  const [reviewedInputId, setReviewedInputId] = useState<string | null>(null);
  const [pendingReviewInput, setPendingReviewInput] = useState<string | null>(null);
  const [feedbackSnapshot, setFeedbackSnapshot] = useState<(LiveCalculationSnapshot & {scope:string}) | null>(null);
  const currentRoute = parsePageRoute(pathname, search);
  function navigate(route: AppRoute, replace = false) {
    const href = routeHref(route);
    // Native history updates Next's location hooks without remounting the shell.
    if (replace) window.history.replaceState(null, "", href);
    else window.history.pushState(null, "", href);
    if (!(route.view === "editor" && view === "editor")) window.scrollTo({ top: 0, behavior: "instant" });
  }
  function setView(next: View) {
    navigate({ view: next, preview,
      ...(next === "editor" ? calculation ? { calculationId: calculation.id, section: group } : { calculatorId: manifest?.id || chosen, mode: currentRoute?.mode || "example", section: group } : {}),
      ...(next === "results" && selectedRun ? { calculationId: selectedRun.calculation_id, runId: selectedRun.id } : {}),
    });
  }
  function signOut() {
    return perform(async () => {
      await request("/api/auth/signout", { method: "POST" });
      try { for (const key of Object.keys(sessionStorage)) if (key.startsWith("geoflow-draft:")) sessionStorage.removeItem(key); } catch {}
      setWorkspace(null);
      setSelectedPlan(null);
      router.replace("/");
    });
  }
  const [workspace, setWorkspace] = useState<Workspace | null>(null),
    [loading, setLoading] = useState(!preview),
    [view, setViewState] = useState<View>("overview");
  const [manifest, setManifest] = useState<Manifest | null>(
      preview ? (previewManifest as unknown as Manifest) : null,
    ),
    [approved, setApproved] = useState(preview && previewApproval.approved);
  const [localModelReview, setLocalModelReview] = useState(false);
  const [calculation, setCalculation] = useState<Calculation | null>(null),
    [inputs, setInputs] = useState<InputValues>({}),
    [numericDrafts, setNumericDrafts] = useState<Record<string, string>>({}),
    [name, setName] = useState(""),
    [group, setGroup] = useState("reservoir");
  const [runs, setRuns] = useState<Run[]>([]),
    [selectedRun, setSelectedRun] = useState<Run | null>(null),
    [modal, setModal] = useState(false),
    [chosen, setChosen] = useState("state-rent");
  const [inputView, setInputView] = useState<CalculatorInputView>("form");
  const [inputViewLoaded, setInputViewLoaded] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  useEffect(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(CALCULATOR_INPUT_VIEW_STORAGE_KEY); } catch {}
    setInputView(calculatorInputViewFromStorage(stored));
    setInputViewLoaded(true);
  }, []);
  useEffect(() => {
    if (!inputViewLoaded) return;
    try { window.localStorage.setItem(CALCULATOR_INPUT_VIEW_STORAGE_KEY, inputView); } catch {}
  }, [inputView, inputViewLoaded]);
  const currentEditorEntity = currentRoute?.view === "editor"
    ? (preview ? `preview@${previewManifest.version}` : workspace?.user.email || "") + ":" +
      (currentRoute.calculationId || `new:${currentRoute.calculatorId}:${currentRoute.mode || "blank"}`)
    : "";
  const feedbackScope = draftKey + ":" + (manifest ? manifest.id + "@" + manifest.version : "");
  const currentFeedback = feedbackSnapshot?.scope === feedbackScope ? feedbackSnapshot : null;
  const latestSuccessfulRun = manifest
    ? runs.find((run) =>
        run.status === "succeeded" &&
        run.calculator_version === manifest.version &&
        isLiveCalculationResult(run.result) &&
        run.result.calculatorId === manifest.id &&
        run.result.calculatorVersion === manifest.version,
      )
    : undefined;
  const savedRunBaseline = latestSuccessfulRun && isLiveCalculationResult(latestSuccessfulRun.result)
    ? {
        runId: latestSuccessfulRun.id,
        inputs: latestSuccessfulRun.inputs,
        result: latestSuccessfulRun.result,
      }
    : undefined;
  const receiveFeedbackSnapshot = useCallback((snapshot: LiveCalculationSnapshot) => {
    setFeedbackSnapshot({...snapshot,scope:feedbackScope});
  },[feedbackScope]);
  useEffect(() => {
    const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
    setLocalModelReview(
      preview &&
        process.env.NODE_ENV === "development" &&
        process.env.NEXT_PUBLIC_LOCAL_MODEL_REVIEW === "true" &&
        loopbackHosts.has(window.location.hostname.toLowerCase()),
    );
  }, [preview]);
  const isLocalModelReview = preview && localModelReview;
  const submitting = useRef(false),
    submission = useRef<{ revision: number; key: string } | null>(null);
  const request = useCallback(
    async (path: string, options: RequestInit = {}) => {
      const response = await fetch(path, {
        ...options,
        headers: { "Content-Type": "application/json", ...options.headers },
      });
      const data = await response.json();
      if (response.status === 401) setWorkspace(null);
      if (!response.ok)
        throw new Error(data.error || "The request could not be completed.");
      return data;
    },
    [],
  );
  const refresh = useCallback(async () => {
    if (preview) return;
    try {
      setWorkspace(await request("/api/bootstrap"));
      setError("");
    } catch (e) {
      if (e instanceof Error && !e.message.includes("sign in"))
        setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [preview, request]);
  async function refreshAfterDeletion() {
    try {
      const latest = await request("/api/bootstrap", { cache: "no-store" }) as Workspace;
      if (latest.user.email !== workspace?.user.email) return;
      const remaining = new Set(latest.calculations.map((item) => item.id));
      try {
        for (const item of workspace.calculations) {
          if (!remaining.has(item.id)) sessionStorage.removeItem(`geoflow-draft:${workspace.user.email}:${item.id}`);
        }
      } catch { /* Optional browser storage does not block refreshing saved work. */ }
      setWorkspace(latest);
      if (selectedRun && !remaining.has(selectedRun.calculation_id)) setSelectedRun(null);
      if (calculation && !remaining.has(calculation.id)) {
        loadedEntity.current = "";
        setCalculation(null);
        setRuns([]);
        setInputs({});
        setNumericDrafts({});
        setDirty(false);
        setDraftKey("");
        if (view === "editor" || view === "results") navigate({ view: "saved", preview: false });
      }
    } catch {
      setError("The deletion completed, but the project list could not refresh. Reload to see your remaining saved calculations.");
    }
  }
  useEffect(() => {
    if (preview) return;
    refresh();
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => document.removeEventListener("visibilitychange", refreshWhenVisible);
  }, [preview, refresh]);
  useEffect(() => {
    if (!selectedRun || !["queued", "running"].includes(selectedRun.status))
      return;
    const id = selectedRun.id;
    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function processRun() {
      try {
        const { run } = await request("/api/runs/" + id + "/process", {
          method: "POST", signal: controller.signal,
        });
        if (cancelled) return;
        setSelectedRun(run);
        setRuns((old) => old.map((r) => (r.id === id ? run : r)));
        if (!["queued", "running"].includes(run.status)) return;
      } catch {
        if (cancelled) return;
        // The immutable job survives a lost response. Retry its ID instead of
        // submitting another run or discarding its saved input snapshot.
      }
      if (!cancelled) timer = setTimeout(() => void processRun(), 5000);
    }
    void processRun();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [selectedRun?.id, selectedRun && ["queued", "running"].includes(selectedRun.status), request]);
  const editable = preview || !!workspace?.canWrite;
  const curve = manifest ? typeWellCurve(manifest, inputs) : undefined;
  const pendingNumericEdits = Object.keys(numericDrafts).some((id) => !curve?.presetValues.has(id));
  const subscription = workspace?.subscription ?? null;
  const subscriptionStatus = subscriptionDisplayStatus(subscription);
  const hasCurrentPaidPeriod = subscriptionStatus === "Active" || subscriptionStatus === "Past due";
  const catalog: CatalogItem[] = preview
    ? [
        {
          id: "state-rent",
          name: previewManifest.name,
          description: previewManifest.description,
          current_version: previewManifest.version,
        },
      ]
    : workspace?.calculators || [];
  async function perform(action: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }
  async function loadManifest(id: string, version?: string) {
    if (preview)
      return {
        manifest: previewManifest as unknown as Manifest,
        approved: previewApproval.approved,
      };
    return request(
      "/api/calculators/" +
        encodeURIComponent(id) +
        (version ? "?version=" + encodeURIComponent(version) : ""),
      { cache: "no-store" },
    );
  }
  useEffect(() => {
    if (loading) return;
    const entity = currentRoute && (preview ? `preview@${previewManifest.version}` : workspace?.user.email) + ":" +
      (currentRoute.calculationId || `new:${currentRoute.calculatorId}:${currentRoute.mode || "blank"}`);
    // A section address change needs no data reload or temporary loading screen.
    // Keep the editor, live results, and their scroll positions mounted.
    if (currentRoute?.view === "editor" && view === "editor" && manifest &&
        (preview || workspace) && loadedEntity.current === entity) {
      setGroup(manifest.groups.some(g => g.id === currentRoute.section) ? currentRoute.section! : manifest.groups[0].id);
      setRouteError("");
      setRouteLoading(false);
      return;
    }
    let cancelled = false;
    setRouteLoading(true);
    setRouteError("");
    setModal(false);
    async function openRoute() {
      const route = currentRoute;
      if (!route) throw new Error("This page could not be found.");
      const plan = searchParams.get("plan");
      if (plan === "month" || plan === "year") setSelectedPlan(plan);
      const wantsSignIn = route.view === "signin" || searchParams.has("signin") || searchParams.has("error");
      if (!preview && !workspace) {
        setEntry(route.view === "sales" && !wantsSignIn ? "sales" : "signin");
        return;
      }
      if (route.view === "sales" || route.view === "signin") {
        let returnTo = searchParams.get("next");
        try {
          returnTo ||= sessionStorage.getItem("geoflow-return-to");
          sessionStorage.removeItem("geoflow-return-to");
          const priorPlan = sessionStorage.getItem("geoflow-selected-plan");
          sessionStorage.removeItem("geoflow-selected-plan");
          if (priorPlan === "month" || priorPlan === "year") {
            setSelectedPlan(priorPlan);
            returnTo ||= "/subscription?plan=" + priorPlan;
          }
        } catch {}
        const safeNext = safeReturnPath(returnTo);
        if (safeNext !== "/" && !safeNext.startsWith("/signin")) { router.replace(safeNext); return; }
        if (route.view === "signin" || (workspace?.canWrite && window.location.hash !== "#plans")) { router.replace("/workspace"); return; }
        setEntry("sales");
        setShowPlans(window.location.hash === "#plans");
        return;
      }
      setEntry("workspace");
      setShowPlans(false);
      try {
        sessionStorage.removeItem("geoflow-return-to");
        sessionStorage.removeItem("geoflow-selected-plan");
      } catch {}
      if ((route.view === "models" && !workspace?.user.isAdmin) || (preview && route.view === "settings"))
        throw new Error("This page is not available for this account.");
      if (route.view !== "editor" && route.view !== "results") {
        setViewState(route.view);
        return;
      }
      const entity = (preview ? `preview@${previewManifest.version}` : workspace!.user.email) + ":" + (route.calculationId || `new:${route.calculatorId}:${route.mode || "blank"}`);
      const key = "geoflow-draft:" + entity;
      let m = manifest;
      if (loadedEntity.current !== entity) {
        let c: Calculation | null = null;
        let history: Run[] = [];
        if (route.calculationId) {
          if (preview) throw new Error("Saved calculations are available in your signed-in workspace.");
          const detail = await request("/api/calculations/" + route.calculationId);
          c = detail.calculation;
          history = detail.runs;
        }
        let draft: SessionDraft | null = null;
        try {
          const stored = JSON.parse(sessionStorage.getItem(key) || "null");
          if (isSessionDraft(stored)) draft = stored;
        } catch {}
        if (c && draft && draft.revision !== c.revision) draft = null;
        const modelId = c?.calculator_id || route.calculatorId!;
        // An unsaved draft is pinned to the version that shaped its inputs.
        // Restore that exact manifest so a later release cannot silently
        // discard or remap the user's session-only work.
        // The anonymous preview has one bundled manifest; authenticated drafts
        // can recover their exact published version through the model API.
        const requestedVersion = c?.calculator_version || (!c && !preview ? draft?.version : undefined);
        let model: Awaited<ReturnType<typeof loadManifest>>;
        try {
          model = await loadManifest(modelId, requestedVersion);
        } catch (loadError) {
          if (!c && draft && requestedVersion) {
            const detail = loadError instanceof Error ? ` ${loadError.message}` : "";
            throw new Error(`This unsaved draft uses model version ${requestedVersion}, which could not be restored. Its inputs are still saved in this browser session.${detail}`);
          }
          throw loadError;
        }
        if (cancelled) return;
        if (model.manifest.id !== modelId || (requestedVersion && model.manifest.version !== requestedVersion)) {
          if (!c && draft && requestedVersion)
            throw new Error(`This unsaved draft uses model version ${requestedVersion}, which could not be restored. Its inputs are still saved in this browser session.`);
          throw new Error("The calculator version returned by the server did not match this project.");
        }
        m = model.manifest;
        if (draft && draft.version !== model.manifest.version) draft = null;
        setCalculation(c);
        setManifest(m);
        setApproved(model.approved);
        setRuns(history);
        setSelectedRun(null);
        setName(draft?.name ?? c?.name ?? (route.mode === "example" ? m!.name + " example" : "Untitled calculation"));
        setNumericDrafts({});
        setInputs(draft?.inputs ?? c?.inputs ?? initialInputs(m!, route.mode || "blank"));
        setDirty(!!draft || !c);
        setDraftKey(key);
        loadedEntity.current = entity;
        submission.current = null;
        setNotice(draft ? "Restored your unsaved inputs from this browser session." : "");
      }
      if (cancelled) return;
      if (route.view === "editor") setGroup(m!.groups.some(g => g.id === route.section) ? route.section! : m!.groups[0].id);
      if (route.view === "results") {
        const data = await request("/api/runs/" + route.runId);
        if (cancelled) return;
        if (data.run.calculation_id !== route.calculationId) throw new Error("This result does not belong to this calculation.");
        setSelectedRun(data.run);
      }
      setViewState(route.view);
    }
    openRoute().catch(e => { if (!cancelled) setRouteError(e instanceof Error ? e.message : "Unable to open this page."); }).finally(() => { if (!cancelled) setRouteLoading(false); });
    return () => { cancelled = true; };
  // Data is reopened only when the address or signed-in account changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, search, loading, workspace?.user.email, preview]);

  useEffect(() => {
    if (routeLoading || !draftKey || !manifest || !dirty || view !== "editor" ||
        !currentEditorEntity || loadedEntity.current !== currentEditorEntity) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ name, inputs, version: manifest.version, revision: calculation?.revision })); } catch {}
  }, [inputs, name, dirty, draftKey, routeLoading, manifest, calculation?.revision, view, currentEditorEntity]);

  async function startNew(mode: "example" | "blank") {
    loadedEntity.current = "";
    const key = "geoflow-draft:" + (preview ? `preview@${previewManifest.version}` : workspace?.user.email) + `:new:${chosen}:${mode}`;
    try { sessionStorage.removeItem(key); } catch {}
    setModal(false);
    const route: AppRoute = { view: "editor", preview, calculatorId: chosen, mode };
    const href = routeHref(route);
    if (pathname + (search ? "?" + search : "") === href) window.location.assign(href);
    else navigate(route);
  }
  async function openCalculation(c: Calculation) {
    navigate({ view: "editor", preview, calculationId: c.id });
  }
  useEffect(() => {
    // Desktop panes scroll independently; narrower windows use the page scroller.
    const panel = inputPanelRef.current;
    panel?.scrollTo({ top: 0, behavior: "instant" });
    if (panel && getComputedStyle(panel).overflowY === "auto") return;
    const scroller = panel?.closest<HTMLElement>(".content--calculator-editor");
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
      scroller.scrollTo({ top: 0, behavior: "instant" });
    } else {
      panel?.closest("#calculator-input-panel")?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [group]);

  function selectInputSection(section: string) {
    if (!currentRoute || group === section) return;
    navigate({ ...currentRoute, section });
  }
  function reviewCalculationInput(id: string) {
    const field = manifest?.fields.find((candidate) => candidate.id === id);
    if (!field) return;
    setReviewedInputId(id);
    setPendingReviewInput(id);
    selectInputSection(field.group);
  }
  useEffect(() => {
    setReviewedInputId(null);
    setPendingReviewInput(null);
  }, [inputs, draftKey]);
  useEffect(() => {
    if (!pendingReviewInput || routeLoading || !manifest ||
        manifest.fields.find((field) => field.id === pendingReviewInput)?.group !== group) return;
    const frame = requestAnimationFrame(() => {
      const container = document.getElementById("input-review-" + pendingReviewInput);
      let ancestor = container?.parentElement;
      while (ancestor) {
        if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
        ancestor = ancestor.parentElement;
      }
      container?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      const control = container?.querySelector<HTMLElement>("input:checked, input:not([type=radio]), select")
        ?? container?.querySelector<HTMLElement>("input") ?? container;
      control?.focus({ preventScroll: true });
      setPendingReviewInput(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingReviewInput, group, routeLoading, manifest]);
  function restoreWorkingInputs(workingInputs: InputValues) {
    if (!editable) return;
    setInputs({ ...workingInputs });
    setNumericDrafts({});
    setDirty(true);
    setNotice("Restored the last working inputs. Save when you’re ready.");
  }
  function updateInput(id: string, value: string | number | null) {
    setInputs((old) => changeInput(manifest, old, id, value));
    if (manifest && inputs[id] !== value && (manifest.fields.some((field) => field.dependsOn === id) || (manifest.id === "state-rent" && id === "C5")))
      setNotice("Choose units for the selected fluid and review the volume and flow rate amounts. Numeric values have not been converted.");
    setDirty(true);
  }
  function updateNumericDraft(id: string, rawValue: string) {
    setNumericDrafts((old) => ({ ...old, [id]: rawValue }));
    const parsed = parseInputNumber(rawValue);
    updateInput(id, parsed === undefined ? rawValue : parsed);
  }
  function finishNumericDraft(id: string, rawValue: string) {
    if (parseInputNumber(rawValue) !== undefined) {
      setNumericDrafts((old) => {
        if (!(id in old)) return old;
        const next = { ...old };
        delete next[id];
        return next;
      });
    }
  }
  async function saveDraft() {
    if (!manifest) throw new Error("Choose a calculator first.");
    if (!workspace?.canWrite)
      throw new Error("An active subscription is required to save changes.");
    if (!name.trim()) throw new Error("Give this calculation a name.");
    const errors = validateInputs(inputs, manifest, false);
    if (errors.length) throw new Error(errors.slice(0, 3).join(" "));
    if (calculation && !dirty) return calculation;
    const data = await request(
      "/api/calculations" + (calculation ? "/" + calculation.id : ""),
      {
        method: calculation ? "PATCH" : "POST",
        body: JSON.stringify({
          name: name.trim(),
          inputs,
          calculatorId: manifest.id,
          version: manifest.version,
          revision: calculation?.revision,
        }),
      },
    );
    setCalculation(data.calculation);
    setDirty(false);
    setWorkspace((old) =>
      old
        ? {
            ...old,
            calculations: [
              data.calculation,
              ...old.calculations.filter((c) => c.id !== data.calculation.id),
            ],
          }
        : old,
    );
    try { if (draftKey) sessionStorage.removeItem(draftKey); } catch {}
    navigate({ view: "editor", preview, calculationId: data.calculation.id, section: group }, true);
    setNotice("Inputs saved. Earlier completed runs are unchanged.");
    return data.calculation as Calculation;
  }
  function openUpdatedCopy(updatedCalculation: Calculation) {
    setWorkspace((old) => old ? {
      ...old,
      calculations: [updatedCalculation, ...old.calculations.filter((item) => item.id !== updatedCalculation.id)],
    } : old);
    navigate({ view: "editor", preview: false, calculationId: updatedCalculation.id });
  }
  function updateUnsavedDraft(targetManifest: Manifest, migratedInputs: InputValues) {
    setManifest(targetManifest);
    setApproved(true);
    setInputs({ ...migratedInputs });
    setNumericDrafts({});
    setDirty(true);
    setFeedbackSnapshot(null);
    setReviewedInputId(null);
    setPendingReviewInput(null);
    setGroup((current) => targetManifest.groups.some((item) => item.id === current)
      ? current
      : targetManifest.groups[0]?.id || "reservoir");
    submission.current = null;
    setNotice(`Draft inputs updated to model version ${targetManifest.version}. Review the input fields, then choose Calculate results when ready.`);
  }
  async function runCalculation() {
    await perform(async () => {
      if (!workspace?.savedRunsEnabled)
        throw new Error("Saved runs and new Excel exports are temporarily unavailable. You can still save inputs and view live results.");
      if (!manifest || !approved)
        throw new Error("This calculator is awaiting numerical approval.");
      const errors = validateInputs(inputs, manifest, true);
      if (errors.length) throw new Error(errors.slice(0, 4).join(" "));
      const c = await saveDraft();
      if (!submission.current || submission.current.revision !== c.revision)
        submission.current = { revision: c.revision, key: crypto.randomUUID() };
      const { run } = await request("/api/calculations/" + c.id + "/runs", {
        method: "POST",
        headers: { "Idempotency-Key": submission.current.key },
        body: JSON.stringify({ revision: c.revision }),
      });
      setRuns((old) => [run, ...old.filter((r) => r.id !== run.id)]);
      setSelectedRun(run);
      navigate({ view: "results", preview, calculationId: run.calculation_id, runId: run.id });
      submission.current = null;
    });
  }
  async function duplicate() {
    await perform(async () => {
      if (!calculation) return;
      const { calculation: c } = await request(
        "/api/calculations/" + calculation.id + "/duplicate",
        { method: "POST" },
      );
      setWorkspace((old) =>
        old ? { ...old, calculations: [c, ...old.calculations] } : old,
      );
      setCalculation(c);
      setName(c.name);
      setNumericDrafts({});
      setInputs(c.inputs);
      setRuns([]);
      setSelectedRun(null);
      setDirty(false);
      submission.current = null;
      navigate({ view: "editor", preview, calculationId: c.id });
      setNotice("Created an independent copy of the saved inputs.");
    });
  }
  async function download(run: Run) {
    await perform(async () => {
      const { url } = await request("/api/runs/" + run.id + "/download");
      window.location.assign(url);
    });
  }
  async function selectRun(run: Run) {
    navigate({ view: "results", preview, calculationId: run.calculation_id || calculation!.id, runId: run.id });
  }
  async function billing(action: "portal" | "month" | "year") {
    await perform(async () => {
      const { url } = await request(
        "/api/billing/" + (action === "portal" ? "portal" : "checkout"),
        {
          method: "POST",
          body:
            action === "portal"
              ? undefined
              : JSON.stringify({ interval: action }),
        },
      );
      window.location.assign(url);
    });
  }
  const accountControls =
    workspace && !preview ? (
      <AccountControls
        user={workspace.user}
        busy={busy}
        onSettings={() => setView("settings")}
        onSignOut={signOut}
      />
    ) : null;
  const workspaceMessages = (
    <>
      {error && (
        <div role="alert" className="notice">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="notice success">
          {notice}
        </div>
      )}
      {!preview && workspace?.canWrite && !workspace.savedRunsEnabled && currentRoute?.view === "editor" && (
        <div className="notice" id="saved-runs-unavailable">
          Saved runs and new Excel exports are temporarily unavailable. You can still save inputs and view live results.
        </div>
      )}
      {!editable && (
        <div className="notice">
          <ShieldCheck size={18} />
          <span>
            Your saved inputs and results remain available. Subscribe to
            create, edit, duplicate, or run calculations.
          </span>
        </div>
      )}
    </>
  );
  const calculationSaveStatus = preview ? "Browser draft" : dirty
    ? (calculation ? "Unsaved changes" : "Not saved yet") : "Saved";
  const isCalculatorWorkspace = currentRoute?.view === "editor" || currentRoute?.view === "results";
  const returnToSaved = !!currentRoute?.calculationId;
  const editorActions = (
    <div className="actions">
      <button
        className="btn"
        disabled={!calculation || !workspace?.canWrite || busy}
        onClick={duplicate}
      >
        <Copy size={16} />
        Duplicate saved inputs
      </button>
      <button
        className="btn"
        disabled={preview || !editable || busy}
        onClick={() =>
          perform(async () => {
            await saveDraft();
          })
        }
      >
        <Save size={16} />
        Save
      </button>
      <button
        className="btn primary"
        disabled={
          preview ||
          !editable ||
          !approved ||
          !workspace?.savedRunsEnabled ||
          busy ||
          runs.some((r) => ["queued", "running"].includes(r.status))
        }
        aria-describedby={!preview && !workspace?.savedRunsEnabled ? "saved-runs-unavailable" : undefined}
        title={!preview && !workspace?.savedRunsEnabled ? "Saved runs and new Excel exports are temporarily unavailable" : undefined}
        onClick={runCalculation}
      >
        <Zap size={16} />
        Save & run
      </button>
    </div>
  );
  const currentInputGroup = manifest?.groups.find((candidate) => candidate.id === group);
  const currentInputGroupIndex = manifest?.groups.findIndex((candidate) => candidate.id === group) ?? -1;
  const previousInputGroup = manifest?.groups[currentInputGroupIndex - 1];
  const nextInputGroup = manifest?.groups[currentInputGroupIndex + 1];

  if (loading || (routeLoading && !workspace && !preview))
    return <LoadingSpinner fullPage />;
  if (routeError) return <div className="empty"><Brand /><h1>Unable to open this page</h1><p>{routeError}</p><a className="btn primary" href={preview ? "/preview" : "/workspace"}>Back to workspace</a></div>;
  if (!preview && !workspace && entry !== "sales")
    return (
      <Auth
        error={error}
        plan={selectedPlan}
        returnTo={pathname === "/signin" ? safeReturnPath(searchParams.get("next")) : pathname + (search ? "?" + search : "")}
      />
    );
  if (!preview && (!workspace?.canWrite || showPlans) && entry !== "workspace")
    return (
      <SalesPage
        signedIn={!!workspace}
        billingEnabled={!!workspace?.billingEnabled}
        busy={busy}
        error={error}
        accountControls={accountControls}
        onSignIn={() => {
          setSelectedPlan(null);
          router.push("/signin");
        }}
        onWorkspace={() => {
          setEntry("workspace");
          setView("overview");
        }}
        onChoosePlan={(interval) => {
          setSelectedPlan(interval);
          if (!workspace) {
            router.push("/signin?plan=" + interval + "&next=" + encodeURIComponent("/subscription?plan=" + interval));
            return;
          }
          if (workspace.billingEnabled) {
            void billing(interval);
            return;
          }
          setEntry("workspace");
          router.push("/subscription?plan=" + interval);
          setNotice(
            `You selected the ${interval === "year" ? "annual" : "monthly"} plan. Checkout is not open yet; you have not been charged.`,
          );
        }}
      />
    );
  return (
    <div className={`app${isCalculatorWorkspace ? " app--calculator" : ""}`}>
      {!isCalculatorWorkspace && <aside className="side">
        <Brand href={preview ? "/preview" : "/workspace"} onNavigate={() => setView("overview")} />
        <nav className="nav" aria-label="Main navigation">
          {(
            [
              { id: "overview", label: "Overview", icon: Gauge },
              { id: "saved", label: "Saved Calculations", icon: FolderOpen },
              { id: "catalog", label: "Calculators", icon: FlaskConical },
              { id: "billing", label: "Subscription", icon: Sparkles },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              aria-label={label}
              className={view === id ? "active" : ""}
              aria-current={view === id ? "page" : undefined}
              onClick={() => setView(id)}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          {preview ? (
            <a className="sidebar-plans" href="/signin" aria-label="Sign in">
              <span>Sign in</span><ArrowRight size={18} aria-hidden="true" />
            </a>
          ) : (
            <button
              aria-label="Sign out"
              disabled={busy}
              onClick={signOut}
            >
              <LogOut size={16} />
              <span>Sign out</span>
            </button>
          )}
        </div>
      </aside>}
      <main className="main">
        {preview && (
          <div className="preview-bar">
            {isLocalModelReview
              ? previewApproval.approved
                ? `LOCAL PREVIEW · Approved model ${previewManifest.version}; changes stay in this browser session`
                : "LOCAL MODEL REVIEW · Private candidate calculations; changes stay in this browser session"
              : "INTERFACE PREVIEW · Changes stay in this browser session"}
          </div>
        )}
        {isCalculatorWorkspace ? (
          <header className="calculator-toolbar">
            <div className="calculator-toolbar__identity">
              <button className="btn ghost calculator-toolbar__back" onClick={() => setView(returnToSaved ? "saved" : "catalog")}>
                <ArrowLeft size={18} aria-hidden="true" />
                <span>{returnToSaved ? "Saved Calculations" : "Calculators"}</span>
              </button>
              <span className="calculator-toolbar__divider" aria-hidden="true" />
              <img className="calculator-toolbar__mark" src="/whittaker-geo-icon.svg" width="34" height="34" alt="" />
              <div className="calculator-toolbar__model">
                <h1>{routeLoading ? "Opening calculator…" : manifest?.name || "Calculator workspace"}</h1>
                <span>{currentRoute?.view === "results" ? "Saved calculation results" : "Calculator workspace"}</span>
              </div>
            </div>
            <div className="calculator-toolbar__actions">
              {currentRoute?.view === "editor" && !routeLoading && editorActions}
              {accountControls}
            </div>
          </header>
        ) : (
          <header className="top">
          <div className="crumb">
            <strong>
              {view === "editor"
                ? "Calculation"
                : view === "results"
                  ? "Results"
                  : view === "catalog"
                    ? "Calculators"
                    : view === "billing"
                      ? "Subscription"
                      : view === "saved" ? "Saved Calculations" : view === "settings" ? "Settings" : view === "models" ? "Calculator workbooks"
                      : "Overview"}
            </strong>
          </div>
          <div className="top-actions">
            <button
              className="btn primary"
              aria-label="New calculation"
              disabled={!editable || busy}
              onClick={() => {
                setChosen(catalog[0]?.id || "state-rent");
                setModal(true);
              }}
            >
              <Plus size={16} />
              <span className="new-calculation-label">New calculation</span>
            </button>
            {accountControls}
          </div>
        </header>
        )}
        <div className={`content${currentRoute?.view === "editor" ? " content--calculator-editor" : ""}`}>
          {routeLoading ? <LoadingSpinner /> : <>
          {view !== "editor" && workspaceMessages}
          {(view === "overview" || view === "saved") && (
            <>
              <div className="eyebrow">{view === "saved" ? "Your project library" : "Economics, with clarity"}</div>
              <h1 className="title">{view === "saved" ? "Saved Calculations" : "Your calculations"}</h1>
              <p className="subtitle">
                {view === "saved" ? "Reopen a saved calculation to review inputs, make changes, or view earlier results." : "Build a scenario. Compare the results. Keep every run."}
              </p>
              {view === "overview" && <div className="metrics">
                <Metric
                  label="Saved calculations"
                  value={String(workspace?.calculations.length || 0)}
                />
                <Metric
                  label="Available calculators"
                  value={String(catalog.length)}
                />
                <Metric
                  label="Workspace access"
                  value={
                    preview
                      ? "Preview"
                      : editable
                        ? "Active subscription"
                        : "View and download"
                  }
                />
              </div>}
              <div className="section-head">
                <h2>Saved projects</h2>
                {!preview && <button className="btn ghost" type="button" onClick={() => setView("settings")}>Manage saved calculations</button>}
              </div>
              <div className="card">
                {workspace?.calculations.length ? (
                  <div className="table-scroll">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Calculation</th>
                          <th>Last edited</th>
                          <th>Revision</th>
                          <th>Open</th>
                        </tr>
                      </thead>
                      <tbody>
                        {workspace.calculations.map((c) => (
                          <tr key={c.id}>
                            <td>
                              <strong>{c.name}</strong>
                              <div className="small">
                                {catalog.find((m) => m.id === c.calculator_id)
                                  ?.name || c.calculator_id}
                              </div>
                            </td>
                            <td>{when(c.updated_at)}</td>
                            <td>{c.revision}</td>
                            <td>
                              <button
                                className="btn"
                                disabled={busy}
                                aria-label={"Open " + c.name}
                                onClick={() => openCalculation(c)}
                              >
                                <ArrowRight size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="empty">
                    <FolderOpen size={30} />
                    <h3>A place for every scenario</h3>
                    <p>
                      Start with an example or enter your own project
                      assumptions.
                    </p>
                    <button
                      className="btn primary"
                      disabled={!editable}
                      onClick={() => setModal(true)}
                    >
                      <Plus size={16} />
                      Create a calculation
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
          {view === "catalog" && (
            <>
              <div className="eyebrow">Calculator library</div>
              <h1 className="title">Explore the models</h1>
              <p className="subtitle">
                One subscription includes every current and future calculator.
              </p>
              <div className="catalog-grid" style={{ marginTop: 28 }}>
                {catalog.map((c) => (
                  <article className="card catalog-card" key={c.id}>
                    <div className="catalog-icon">
                      <FlaskConical />
                    </div>
                    <h3>{c.name}</h3>
                    <p>{c.description}</p>
                    <div className="small">
                      Model version {c.current_version}
                    </div>
                    <button
                      className="btn primary"
                      disabled={!editable || busy}
                      onClick={() => {
                        setChosen(c.id);
                        setModal(true);
                      }}
                    >
                      New calculation
                      <ArrowRight size={15} />
                    </button>
                  </article>
                ))}
              </div>
            </>
          )}
          {view === "editor" && manifest && (
            <>
              <div className="calculator-context">
                <div className="calculator-context__name">
                  <div className="calculator-context__name-heading">
                    <label className="form-label" htmlFor="calculation-name">Calculation name</label>
                    <p className="calculator-name-help" id="calculation-name-help">
                      {editable ? "Click to rename" : "Saved calculation"}
                    </p>
                    <span className="calculator-save-status" role="status" aria-label={`Save status: ${calculationSaveStatus}`}>{calculationSaveStatus}</span>
                  </div>
                  <div className="calculator-name-control">
                    <input
                      id="calculation-name"
                      className="text-input project-title"
                      aria-describedby="calculation-name-help"
                      maxLength={120}
                      disabled={!editable}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setDirty(true);
                      }}
                    />
                    {editable && <Pencil className="calculator-name-control__icon" size={17} aria-hidden="true" />}
                  </div>
                </div>
                <p className="calculator-context__description">{manifest.description}</p>
              </div>
              {workspaceMessages}
              {!preview && view === "editor" && currentRoute?.view === "editor" &&
                !routeLoading && currentEditorEntity && loadedEntity.current === currentEditorEntity && manifest && (
                <ModelUpdateNotice
                  sourceIdentity={`${workspace?.user.email || "workspace"}:${calculation?.id || draftKey}:${calculation?.revision ?? "draft"}`}
                  calculation={calculation}
                  manifest={manifest}
                  inputs={inputs}
                  name={name}
                  canWrite={!!workspace?.canWrite && !busy}
                  hasWriteAccess={!!workspace?.canWrite}
                  onUpdatedCopy={openUpdatedCopy}
                  onUpdatedDraft={updateUnsavedDraft}
                />
              )}
              {!approved && !isLocalModelReview && (
                <div className="notice">
                  This model is under numerical review. Live calculations will
                  be available after approval.
                </div>
              )}
              <div className={manifest.outputViews?.length ? "model-workbench" : undefined}>
              <div className="form-layout calculator-input-panel" id="calculator-input-panel" data-input-view={inputView}>
                <header className="calculator-input-panel__header">
                  <div className="calculator-input-panel__toolbar">
                    <h2>Calculator inputs</h2>
                    <div className="calculator-input-view-switch" role="group" aria-label="Calculator input layout">
                      <button type="button" aria-pressed={inputView === "form"} className={inputView === "form" ? "active" : ""} onClick={() => setInputView("form")}>Form</button>
                      <button type="button" aria-pressed={inputView === "spreadsheet"} className={inputView === "spreadsheet" ? "active" : ""} onClick={() => setInputView("spreadsheet")}>Spreadsheet</button>
                    </div>
                  </div>
                  <div className="calculator-input-section-control">
                    {inputView === "spreadsheet" && <div className="calculator-input-section-title"><span>Section {currentInputGroupIndex + 1} of {manifest.groups.length}</span><p>{currentInputGroup?.name}</p></div>}
                    <div className="calculator-input-section-picker">
                      <label htmlFor="calculator-input-section">Section {currentInputGroupIndex + 1} of {manifest.groups.length}</label>
                      <select id="calculator-input-section" className="select" value={group} onChange={(event) => selectInputSection(event.target.value)}>
                        {manifest.groups.map((section, index) => <option key={section.id} value={section.id}>{index + 1}. {section.name}</option>)}
                      </select>
                    </div>
                    {currentInputGroup?.help && <HelpDialog {...currentInputGroup.help} />}
                  </div>
                </header>
                <section className="card group-card calculator-input-body" ref={inputPanelRef} aria-labelledby="calculator-active-section" tabIndex={0} aria-label="Scrollable calculator inputs">
                  <h3 className="sr-only" id="calculator-active-section">{currentInputGroup?.name}</h3>
                  {group === "schedule" ? (
                    <Schedule
                      fields={manifest.fields.filter((f) => f.group === group)}
                      reviewedInputId={reviewedInputId}
                      inputs={inputs}
                      setValue={updateInput}
                      numericDrafts={numericDrafts}
                      setNumericDraft={updateNumericDraft}
                      finishNumericDraft={finishNumericDraft}
                      disabled={!editable}
                      worksheet={inputView === "spreadsheet"}
                    />
                  ) : group === "costs" ? (
                    <CostSchedule
                      fields={manifest.fields.filter((f) => f.group === group)}
                      reviewedInputId={reviewedInputId}
                      inputs={inputs}
                      setValue={updateInput}
                      numericDrafts={numericDrafts}
                      setNumericDraft={updateNumericDraft}
                      finishNumericDraft={finishNumericDraft}
                      disabled={!editable}
                      manifest={manifest}
                      worksheet={inputView === "spreadsheet"}
                    />
                  ) : group === "facilities" ? (
                    <FacilitiesSchedule
                      fields={manifest.fields.filter((f) => f.group === group)}
                      reviewedInputId={reviewedInputId}
                      inputs={inputs}
                      setValue={updateInput}
                      numericDrafts={numericDrafts}
                      setNumericDraft={updateNumericDraft}
                      finishNumericDraft={finishNumericDraft}
                      disabled={!editable}
                      manifest={manifest}
                      worksheet={inputView === "spreadsheet"}
                    />
                  ) : (
                    <InputFieldGrid
                      fields={manifest.fields.filter((f) => f.group === group)}
                      manifest={manifest}
                      inputs={inputs}
                      reviewedInputId={reviewedInputId}
                      numericDrafts={numericDrafts}
                      setValue={updateInput}
                      setNumericDraft={updateNumericDraft}
                      finishNumericDraft={finishNumericDraft}
                      disabled={!editable}
                      curve={curve}
                      worksheet={inputView === "spreadsheet"}
                    />
                  )}
                  <InputFeedback specs={(manifest.inputFeedback ?? []).filter(item=>item.group===group)}
                    values={currentFeedback?.result?.inputFeedback}
                    isStale={Boolean(currentFeedback?.isStale || currentFeedback?.result && pendingNumericEdits)} />
                  <p className="small calculator-input-currency-note">
                    Project amounts use USD.
                  </p>
                </section>
                  {inputView === "spreadsheet" && (
                    <nav className="calculator-section-nav calculator-section-nav--worksheet" aria-label="Input worksheet tabs">
                      {manifest.groups.map((g) => (
                        <button
                          type="button"
                          key={g.id}
                          className={g.id === group ? "active" : ""}
                          aria-label={g.name}
                          title={g.name}
                          aria-current={g.id === group ? "true" : undefined}
                          onClick={() => selectInputSection(g.id)}
                        >
                          {INPUT_SECTION_LABELS[g.id] || g.name}
                        </button>
                      ))}
                    </nav>
                  )}
                  {inputView === "form" && (
                    <nav className="calculator-input-steps" aria-label="Input section navigation">
                      <button type="button" className="btn ghost" disabled={!previousInputGroup} onClick={() => previousInputGroup && selectInputSection(previousInputGroup.id)} aria-label="Previous input section"><ArrowLeft size={15} aria-hidden="true" />Previous</button>
                      <button type="button" className="btn" disabled={!nextInputGroup} onClick={() => nextInputGroup && selectInputSection(nextInputGroup.id)} aria-label={nextInputGroup ? `Next input section: ${nextInputGroup.name}` : "Next input section"}>Next{nextInputGroup && `: ${INPUT_SECTION_LABELS[nextInputGroup.id] || nextInputGroup.name}`}<ArrowRight size={15} aria-hidden="true" /></button>
                    </nav>
                  )}
              </div>
              {manifest.outputViews?.length ? <aside className="model-live-panel">
                <LiveCalculation key={draftKey + ":" + manifest.id + "@" + manifest.version} manifest={manifest} inputs={inputs}
                  baseline={savedRunBaseline} pendingEdits={pendingNumericEdits} onSnapshotChange={receiveFeedbackSnapshot}
                  onReviewInput={reviewCalculationInput} onRestoreInputs={editable ? restoreWorkingInputs : undefined}
                  enabled={isLocalModelReview || (!preview && !!workspace?.canWrite && approved)}
                  endpoint={isLocalModelReview ? "/api/local-model-review" : undefined}
                  reviewMode={isLocalModelReview}
                  blockedReason={!approved ? "This model is awaiting numerical approval. You can explore the inputs and guide notes now." : preview ? "Sign in to calculate with your own inputs." : "An active subscription is required for live calculations."} />
              </aside> : null}
              </div>
              <details className="calculator-history">
                <summary><History size={17} aria-hidden="true" /><span>Run history</span><span className="calculator-history__count">{runs.length} {runs.length === 1 ? "run" : "runs"}</span></summary>
                <section className="card group-card">
                  {runs.length ? (
                    <div className="table-scroll">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Submitted</th>
                            <th>Input revision</th>
                            <th>Status</th>
                            <th>Results</th>
                            <th>Export</th>
                          </tr>
                        </thead>
                        <tbody>
                          {runs.map((r) => (
                            <tr key={r.id}>
                              <td>{when(r.created_at)}</td>
                              <td>{r.calculation_revision}</td>
                              <td>
                                <span className="tag">{r.status}</span>
                              </td>
                              <td>
                                <button
                                  className="btn"
                                  onClick={() => selectRun(r)}
                                >
                                  View run
                                </button>
                              </td>
                              <td>
                                <button
                                  className="btn"
                                  aria-label={
                                    "Download run " + when(r.created_at)
                                  }
                                  disabled={busy || r.status !== "succeeded"}
                                  onClick={() => download(r)}
                                >
                                  <Download size={15} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="subtitle">
                      Completed runs will appear here. Editing inputs never
                      replaces earlier results.
                    </p>
                  )}
                </section>
              </details>
            </>
          )}
          {view === "results" && selectedRun && (
            <Results
              tab={currentRoute?.section === "detail" || currentRoute?.section === "inputs" ? currentRoute.section : "summary"}
              setTab={(section) => currentRoute && navigate({ ...currentRoute, section })}
              run={selectedRun}
              busy={busy}
              manifest={manifest}
              back={() => setView("editor")}
              download={() => download(selectedRun)}
            />
          )}
          {view === "billing" && (
            <>
              <div className="eyebrow">Your subscription</div>
              <h1 className="title">Every model. One workspace.</h1>
              <p className="subtitle">
                All current and future calculators, saved scenarios, and
                editable result exports.
              </p>
              <div className="notice">
                {subscriptionStatus}
                {subscription?.paid_until && hasCurrentPaidPeriod && ` · Paid through ${when(subscription.paid_until)}`}
                {subscription?.paid_until && subscriptionStatus === "Expired" && ` · Ended ${when(subscription.paid_until)}`}
                {hasCurrentPaidPeriod && subscription?.cancel_at_period_end && " · Cancels at the end of this period"}
                {subscriptionStatus === "Complimentary access" && " · No payment required"}
                {workspace?.canWrite && !hasCurrentPaidPeriod && subscriptionStatus !== "Complimentary access" &&
                  <div>Calculation access is included for your account.</div>}
              </div>
              <div className="billing-grid">
                {(["month", "year"] as const).map((interval) => (
                  <div className={`card plan${interval === "year" ? " plan-annual" : ""}`} key={interval}>
                    {interval === "year" && <div className="plan-savings-header"><Sparkles size={18} aria-hidden="true" /><strong>Save 17%</strong><span>with annual billing</span></div>}
                    <span className="tag">
                      {interval === "month" ? "Monthly" : "Annual"}
                      {selectedPlan === interval && " · Selected"}
                    </span>
                    <div className="price">
                      {interval === "month" ? "$49.99" : "$499.99"}
                      <span> / {interval} CAD</span>
                    </div>
                    <p className="subtitle">
                      {interval === "year" ? "Save CAD $99.89 a year compared with monthly billing." : "One account. Full calculator access."}
                    </p>
                    <button
                      className="btn primary"
                      disabled={
                        !workspace?.billingEnabled ||
                        busy ||
                        !!workspace?.canWrite
                      }
                      onClick={() => billing(interval)}
                    >
                      Choose {interval === "month" ? "monthly" : "annual"}
                    </button>
                  </div>
                ))}
              </div>
              {!workspace?.billingEnabled && (
                <div className="notice">
                  Checkout is not available yet. Prices are shown in Canadian
                  dollars.
                </div>
              )}
              <button
                className="btn"
                style={{ marginTop: 20 }}
                disabled={!workspace?.billingEnabled || busy}
                onClick={() => billing("portal")}
              >
                Manage billing
              </button>
              <p className="small">
                After your subscription ends, you can still view and download
                saved results.
              </p>
            </>
          )}
          {view === "settings" && workspace && <AccountSettings user={workspace.user} busy={busy} onModels={() => setView("models")} onSubscription={() => setView("billing")} onSignOut={signOut} onDeleted={() => { void refreshAfterDeletion(); }} />}
          {view === "models" && workspace?.user.isAdmin && <AdminModels onBack={() => setView("overview")} />}
          </>}
        </div>
      </main>
      {modal && (
        <div className="modal-shade">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-title"
            className="modal"
          >
            <div className="row">
              <h2 id="new-title">New calculation</h2>
              <button
                className="btn ghost"
                aria-label="Close"
                onClick={() => setModal(false)}
              >
                <X size={18} />
              </button>
            </div>
            <label htmlFor="calculator" className="form-label">
              Calculator
            </label>
            <select
              id="calculator"
              className="select"
              value={chosen}
              onChange={(e) => setChosen(e.target.value)}
            >
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <p style={{ marginTop: 20 }}>
              Start with example values, or leave project inputs blank while
              keeping standard lookup assumptions.
            </p>
            <div className="modal-actions">
              <button
                className="btn"
                disabled={busy}
                onClick={() => startNew("blank")}
              >
                Blank inputs
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => startNew("example")}
              >
                Use example
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function AccountControls({
  user,
  busy,
  onSettings,
  onSignOut,
}: {
  user: Workspace["user"];
  busy: boolean;
  onSettings: () => void;
  onSignOut: () => void;
}) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const initials = (user.name || user.email)
    .split(/[\s@]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return (
    <div className="account-controls">
      <button
        className="account-avatar-fallback"
        aria-label={`Account: ${user.name || user.email}`}
        onClick={onSettings}
      >
        {user.avatarUrl && !photoFailed ? (
          <img
            className="account-avatar"
            src={user.avatarUrl}
            alt="Your profile"
            referrerPolicy="no-referrer"
            onError={() => setPhotoFailed(true)}
          />
        ) : (
          initials
        )}
      </button>
      <button
        className="account-icon"
        aria-label="Settings"
        title="Settings"
        onClick={onSettings}
      >
        <Settings size={19} />
      </button>
      <button
        className="account-icon"
        aria-label="Sign out"
        title="Sign out"
        disabled={busy}
        onClick={onSignOut}
      >
        <LogOut size={19} />
      </button>

    </div>
  );
}

function Auth({
  error: outerError,
  plan,
  returnTo,
}: {
  error: string;
  plan: "month" | "year" | null;
  returnTo: string;
}) {
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    if (!code) return;
    if (code === "verify_google_email") {
      setStatus("Check your inbox to verify your email address and finish signing in.");
      return;
    }
    const messages: Record<string, string> = {
      oauth_failed: "Google sign-in did not finish. Please try again.",
      oauth_state: "Your Google sign-in attempt expired. Please try again.",
      oauth_unavailable: "Google sign-in is temporarily unavailable. Try an email link or try again later.",
      account_ambiguous: "We couldn’t match your account safely. Contact support for help accessing your saved calculations.",
      account_unavailable: "This account can’t sign in right now. Contact support for help accessing your saved calculations.",
      email_unavailable: "We couldn’t send a sign-in link. Try Google or try again later.",
      auth_unavailable: "Sign-in is temporarily unavailable. Please try again later.",
    };
    setError(Object.hasOwn(messages, code) ? messages[code] : "This sign-in link is invalid or expired. Request a new link below.");
  }, []);
  const [email, setEmail] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function signIn(provider: "google" | "email") {
    setBusy(true);
    setError("");
    try {
      const next = safeReturnPath(returnTo);
      try {
        sessionStorage.setItem("geoflow-return-to", next);
        if (plan) sessionStorage.setItem("geoflow-selected-plan", plan);
        else sessionStorage.removeItem("geoflow-selected-plan");
      } catch {
        /* Sign-in still works when optional storage is unavailable. */
      }
      if (provider === "google") {
        window.location.assign("/auth/google?" + new URLSearchParams({ next }));
        return;
      }
      const response = await fetch("/api/auth/email/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, returnTo: next }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error === "invalid_email"
          ? "Enter a valid email address."
          : "We couldn’t send a sign-in link. Please try again.");
      }
      setStatus("Check your inbox for your secure sign-in link.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-card card">
        <div className="auth-header">
          <Brand />
        </div>
        <div className="eyebrow">Project economics, made accessible</div>
        <h1 className="title">Welcome</h1>
        <p className="subtitle">
          Create scenarios, compare outcomes, and keep your work in one private
          workspace.
        </p>
        {plan && (
          <p className="notice">
            Selected:{" "}
            {plan === "year"
              ? "Annual · CAD $499.99/year"
              : "Monthly · CAD $49.99/month"}
            . Sign in to continue. You will not be charged by signing in.
          </p>
        )}
        {(error || outerError) && (
          <div role="alert" className="notice">
            {error || outerError}
          </div>
        )}
        {status && (
          <div role="status" className="notice success">
            {status}
          </div>
        )}
        <button
          className="btn full"
          disabled={busy}
          onClick={() => signIn("google")}
        >
          Continue with Google
        </button>
        <div className="divider">or use an email link</div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void signIn("email");
          }}
        >
          <label className="form-label" htmlFor="email">
            Email address
          </label>
          <input
            className="text-input"
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button className="btn primary full" disabled={busy || !email}>
            Email me a sign-in link
          </button>
        </form>
        <p className="auth-privacy"><span>Whittaker Geoscience</span><a href="/privacy">Privacy policy</a></p>
      </section>
    </main>
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
    </div>
  );
}
function Input({
  field: f,
  value,
  setValue,
  disabled,
  readOnly = false,
  compact = false,
  reviewed = false,
  options,
  help,
  ariaLabel,
  numericDraft,
  setNumericDraft,
  finishNumericDraft,
}: {
  field: Field;
  value: string | number | null | undefined;
  setValue: (v: string | number | null) => void;
  disabled: boolean;
  readOnly?: boolean;
  compact?: boolean;
  reviewed?: boolean;
  options?: string[];
  help?: string;
  ariaLabel?: string;
  numericDraft?: string;
  setNumericDraft?: (rawValue: string) => void;
  finishNumericDraft?: (rawValue: string) => void;
}) {
  const referenceTable = f.referenceTable;
  const usesRadioOptions = f.type === "select" && f.options?.length === 2;
  const [numberFocused, setNumberFocused] = useState(false);
  const precisionHint = f.type === "number" ? inputPrecisionHint(f, value) : undefined;
  return (
    <div className={"field" + (reviewed ? " model-input-review" : "") + (referenceTable ? " model-field--reference" : "")} id={"input-review-" + f.id} tabIndex={-1}>
      {!compact && (
        <div className="model-field-heading">
          {usesRadioOptions
            ? <span className="form-label" id={"input-label-" + f.id}>{f.label}{f.unit && <span className="unit"> {f.unit}</span>}</span>
            : <label className="form-label" id={"input-label-" + f.id} htmlFor={"f-" + f.id}>{f.label}{f.unit && <span className="unit"> {f.unit}</span>}</label>}
          {referenceTable && <a className="model-field-reference__jump" href={`#${referenceTable.id}`}>View play ID reference</a>}
          {f.help && <HelpDialog {...f.help} triggerLabel={`Help for ${f.label}`} />}
        </div>
      )}
      {f.type === "milestone" ? (
        <label className="model-year-choice">
          <input aria-describedby={reviewed ? "input-review-note-" + f.id : undefined} id={"f-" + f.id} type="radio" name={f.radioGroup || "facilities-completion"}
            aria-label={`${f.label}, year ${f.year}`} disabled={disabled}
            checked={value === "X"} onChange={() => setValue("X")} />
          <span className="sr-only">Year {f.year}</span>
        </label>
      ) : usesRadioOptions ? (
        <div className="model-radio-options" role="radiogroup" aria-labelledby={"input-label-" + f.id}>
          {(options ?? f.options ?? []).map((option, index) => <label key={option}>
            <input id={index === 0 ? "f-" + f.id : undefined} aria-describedby={reviewed ? "input-review-note-" + f.id : undefined} type="radio" name={f.id} value={option} checked={value === option} disabled={disabled}
              onChange={() => setValue(option)} />
            <span>{f.optionLabels?.[option] || optionLabel(option)}</span>
          </label>)}
        </div>
      ) : f.type === "select" ? (
        <select
          aria-describedby={[
            reviewed && "input-review-note-" + f.id,
            help && "input-help-" + f.id,
          ].filter(Boolean).join(" ") || undefined}
          id={"f-" + f.id}
          aria-label={compact ? ariaLabel ?? f.label + " year " + f.year : undefined}
          className="select"
          disabled={disabled}
          value={value ?? ""}
          onChange={(e) => setValue(e.target.value)}
        >
          <option value="">Select…</option>
          {f.type === "select" && value && !(options ?? f.options ?? []).includes(String(value)) && <option value={value} disabled>{optionLabel(String(value))} — select a matching unit</option>}
          {(options ?? f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {f.optionLabels?.[o] || optionLabel(o)}
            </option>
          ))}
        </select>
      ) : (
        <input
          aria-describedby={[
            reviewed && "input-review-note-" + f.id,
            help && "input-help-" + f.id,
          ].filter(Boolean).join(" ") || undefined}
          id={"f-" + f.id}
          aria-label={compact ? ariaLabel ?? f.label + " year " + f.year : undefined}
          className="text-input"
          disabled={disabled}
          readOnly={readOnly}
          type="text"
          inputMode={f.type === "number" ? "decimal" : undefined}
          value={f.type === "number"
            ? numericDraft ?? (usesGroupedInputFormat(f) && !numberFocused ? formatInputNumber(f, value) : value ?? "")
            : value ?? ""}
          onFocus={f.type === "number" ? () => setNumberFocused(true) : undefined}
          onChange={(e) => {
            if (f.type === "number") setNumericDraft?.(e.target.value);
            else setValue(e.target.value === "" ? null : e.target.value);
          }}
          onBlur={f.type === "number" ? (e) => {
            finishNumericDraft?.(e.target.value);
            setNumberFocused(false);
          } : undefined}
        />
      )}
      {reviewed && <p id={"input-review-note-" + f.id} className="model-input-review__note">Changed since the last successful calculation.</p>}
      {help && <p id={"input-help-" + f.id} className="small">{help}</p>}
      {precisionHint && <p className="small model-input-precision-hint">{precisionHint}</p>}
      {referenceTable && (
        <section className="model-field-reference" id={referenceTable.id} aria-labelledby={`${referenceTable.id}-title`}>
          <h4 id={`${referenceTable.id}-title`}>{referenceTable.title}</h4>
          <ReferenceTable table={referenceTable} />
        </section>
      )}
    </div>
  );
}

function ReferenceTable({
  table,
  currentPlay,
}: {
  table: FieldReferenceTable;
  currentPlay?: InputValues[string];
}) {
  return (
    <>
      {table.description && <p className="small">{table.description}</p>}
      <div className="model-field-reference__table-scroll">
        <table className="table model-field-reference__table" aria-label={table.title}>
          <thead>
            <tr>{table.columns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={row[table.columns[0].key] ?? index} aria-current={currentPlay && row.playId === currentPlay ? true : undefined}>
                {table.columns.map((column) => <td key={column.key} data-label={column.label}>{row[column.key]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function TypeWellReference({ table, currentPlay }: { table: FieldReferenceTable; currentPlay?: InputValues[string] }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    let scrollFrame = 0;
    function revealLinkedReference() {
      const details = disclosure.current;
      if (!details || window.location.hash !== `#${table.id}`) return;
      details.open = true;
      cancelAnimationFrame(scrollFrame);
      scrollFrame = requestAnimationFrame(() => details.scrollIntoView({ block: "start" }));
    }
    revealLinkedReference();
    window.addEventListener("hashchange", revealLinkedReference);
    return () => {
      cancelAnimationFrame(scrollFrame);
      window.removeEventListener("hashchange", revealLinkedReference);
    };
  }, [table.id]);

  return (
    <details ref={disclosure} id={table.id} className="model-field-reference model-type-well__reference" open>
      <summary>{table.title}</summary>
      <CalculatorPlayReference table={table} currentPlay={currentPlay} />
    </details>
  );
}

type InputMatrixProps = {
  fields: Field[];
  reviewedInputId?: string | null;
  inputs: InputValues;
  setValue: (id: string, value: string | number | null) => void;
  numericDrafts: Record<string, string>;
  setNumericDraft: (id: string, rawValue: string) => void;
  finishNumericDraft: (id: string, rawValue: string) => void;
  disabled: boolean;
};

type ManifestInputMatrixProps = InputMatrixProps & { manifest: Manifest };

function inputPresentation(
  field: Field,
  manifest: Manifest,
  inputs: InputValues,
  curve?: ReturnType<typeof typeWellCurve>,
) {
  const presetValue = curve?.presetValues.get(field.id);
  const readOnly = presetValue !== undefined;
  let help: string | undefined;
  if (curve?.selector.id === field.id) {
    help = "Select G to enter a custom curve.";
  } else if (isFluidUnit(manifest, field) && !(field.dependsOn ? inputs[field.dependsOn] : inputs.C5)) {
    help = "Choose a primary reservoir fluid first.";
  }
  return {
    field: readOnly
      ? { ...field, label: field.label.replace(/^custom (.)/i, (_, first: string) => first.toUpperCase()) }
      : field,
    value: readOnly ? presetValue : inputs[field.id],
    readOnly,
    options: inputOptions(manifest, field, inputs),
    help,
  };
}

function WorksheetInputRows({
  rows,
  inputs,
  manifest,
  reviewedInputId,
  numericDrafts,
  setValue,
  setNumericDraft,
  finishNumericDraft,
  disabled,
  curve,
  heading = "Assumption and input",
}: {
  rows: { rowNumber: number; field: Field; value: InputValues[string]; readOnly: boolean }[];
  inputs: InputValues;
  manifest?: Manifest;
  reviewedInputId?: string | null;
  numericDrafts: Record<string, string>;
  setValue: (id: string, value: string | number | null) => void;
  setNumericDraft: (id: string, rawValue: string) => void;
  finishNumericDraft: (id: string, rawValue: string) => void;
  disabled: boolean;
  curve?: ReturnType<typeof typeWellCurve>;
  heading?: string;
}) {
  if (!rows.length) return null;
  return (
    <div className="worksheet-input-table-wrap">
      <table className="table worksheet-input-table" aria-label={heading}>
        <colgroup><col className="worksheet-input-table__number-column" /><col /></colgroup>
        <thead>
          <tr><th scope="col" className="worksheet-input-table__number-heading">Row</th><th scope="col">{heading}</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const presentation = manifest
              ? inputPresentation(row.field, manifest, inputs, curve)
              : { field: row.field, options: row.field.options ?? [], help: undefined };
            const field = row.field.referenceTable
              ? { ...presentation.field, referenceTable: undefined }
              : presentation.field;
            return (
              <tr key={row.field.id} className={reviewedInputId === row.field.id ? "model-input-review" : undefined}>
                <th scope="row" className="worksheet-input-table__number"><span>{row.rowNumber}</span></th>
                <td>
                  <div className="worksheet-input-table__cell">
                    <div className="worksheet-input-table__field-heading">
                      {field.type === "select" && field.options?.length === 2
                        ? <span className="worksheet-input-table__field-label" id={"input-label-" + field.id}>{field.label}</span>
                        : <label className="worksheet-input-table__field-label" id={"input-label-" + field.id} htmlFor={"f-" + field.id}>{field.label}</label>}
                      {field.unit && <span className="worksheet-input-table__unit">{field.unit}</span>}
                      {row.field.help && <HelpDialog {...row.field.help} triggerLabel={`Help for ${row.field.label}`} />}
                    </div>
                    <Input
                      field={field}
                      value={row.value}
                      setValue={(value) => setValue(row.field.id, value)}
                      disabled={disabled}
                      compact
                      reviewed={reviewedInputId === row.field.id}
                      ariaLabel={field.label}
                      options={presentation.options}
                      help={presentation.help}
                      numericDraft={row.readOnly ? undefined : numericDrafts[row.field.id]}
                      setNumericDraft={(raw) => setNumericDraft(row.field.id, raw)}
                      finishNumericDraft={(raw) => finishNumericDraft(row.field.id, raw)}
                      readOnly={row.readOnly}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function WorksheetInputGrid({
  groupId,
  fields,
  manifest,
  reviewedInputId,
  inputs,
  setValue,
  numericDrafts,
  setNumericDraft,
  finishNumericDraft,
  disabled,
  curve,
}: ManifestInputMatrixProps & { groupId: string; curve?: ReturnType<typeof typeWellCurve> }) {
  const sections = buildWorksheetInputSections(groupId, fields, inputs, curve?.presetValues);
  const referenceField = fields.find((field) => field.id === curve?.selector.id && field.referenceTable);
  const reference = referenceField?.referenceTable;
  return (
    <div className="worksheet-input-grid">
      {sections.map((section) => {
        const followsPlaySelector = !!reference && section.rows.some((row) => row.field.id === referenceField?.id);
        return (
          <section className="worksheet-input-grid__section" key={section.id} aria-labelledby={`${section.id}-title`}>
            <h4 className="worksheet-input-grid__section-title" id={`${section.id}-title`}>{section.title}</h4>
            <WorksheetInputRows
              rows={section.rows}
              inputs={inputs}
              manifest={manifest}
              reviewedInputId={reviewedInputId}
              numericDrafts={numericDrafts}
              setValue={setValue}
              setNumericDraft={setNumericDraft}
              finishNumericDraft={finishNumericDraft}
              disabled={disabled}
              curve={curve}
              heading="Assumption, unit and input"
            />
            {followsPlaySelector && reference && <TypeWellReference table={reference} currentPlay={curve?.playId} />}
          </section>
        );
      })}
    </div>
  );
}

function InputFieldGrid({
  fields,
  manifest,
  reviewedInputId,
  inputs,
  setValue,
  numericDrafts,
  setNumericDraft,
  finishNumericDraft,
  disabled,
  curve,
  worksheet = false,
}: ManifestInputMatrixProps & { curve?: ReturnType<typeof typeWellCurve>; worksheet?: boolean }) {
  const playSelector = fields.find((field) => field.id === curve?.selector.id && field.referenceTable);
  const parameters = playSelector && curve ? fields.filter((field) => curve.parameters.has(field.id)) : [];

  function renderField(field: Field) {
    const presentation = inputPresentation(field, manifest, inputs, curve);
    return (
      <Input
        key={field.id}
        reviewed={reviewedInputId === field.id}
        field={presentation.field}
        options={presentation.options}
        help={presentation.help}
        value={presentation.value}
        setValue={(value) => setValue(field.id, value)}
        numericDraft={presentation.readOnly ? undefined : numericDrafts[field.id]}
        setNumericDraft={(raw) => setNumericDraft(field.id, raw)}
        finishNumericDraft={(raw) => finishNumericDraft(field.id, raw)}
        disabled={disabled}
        readOnly={presentation.readOnly}
      />
    );
  }

  if (worksheet) return (
    <WorksheetInputGrid
      groupId={fields[0]?.group ?? "inputs"}
      fields={fields}
      manifest={manifest}
      inputs={inputs}
      reviewedInputId={reviewedInputId}
      numericDrafts={numericDrafts}
      setValue={setValue}
      setNumericDraft={setNumericDraft}
      finishNumericDraft={finishNumericDraft}
      disabled={disabled}
      curve={curve}
    />
  );

  // Form collects related assumptions together; Spreadsheet retains workbook order.
  const workbookSections = buildWorksheetInputSections(fields[0]?.group ?? "inputs", fields, inputs);
  const sections = Array.from(new Set(workbookSections.map((section) => section.title)), (title) => ({
    ...workbookSections.find((section) => section.title === title)!,
    rows: workbookSections.filter((section) => section.title === title).flatMap((section) => section.rows),
  }));
  return (
    <div className="calculator-form-sections">
      {sections.map((section) => <section className="calculator-form-section" key={section.id} aria-labelledby={`form-${section.id}-title`}>
        <h4 id={`form-${section.id}-title`}>{section.title}</h4>
        <div className="field-grid">
          {section.rows.map(({ field }) => {
            if (parameters.includes(field)) return null;
            const reference = field === playSelector ? field.referenceTable : undefined;
            if (!reference) return renderField(field);
            return (
              <div key={field.id} className="model-type-well">
                {renderField({ ...field, referenceTable: undefined })}
                <div className="model-type-well__parameters">
                  {parameters.map(renderField)}
                </div>
                <TypeWellReference table={reference} currentPlay={curve?.playId} />
              </div>
            );
          })}
        </div>
      </section>)}
    </div>
  );
}

function InputParameterTable({
  fields,
  heading,
  manifest,
  reviewedInputId,
  inputs,
  setValue,
  numericDrafts,
  setNumericDraft,
  finishNumericDraft,
  disabled,
}: ManifestInputMatrixProps & { heading: string }) {
  if (!fields.length) return null;
  const rows = fields.map((field, index) => ({
    rowNumber: index + 1,
    field,
    value: inputs[field.id],
    readOnly: false,
  }));
  return (
    <WorksheetInputRows
      rows={rows}
      inputs={inputs}
      manifest={manifest}
      reviewedInputId={reviewedInputId}
      numericDrafts={numericDrafts}
      setValue={setValue}
      setNumericDraft={setNumericDraft}
      finishNumericDraft={finishNumericDraft}
      disabled={disabled}
      heading={heading}
    />
  );
}

function CostCurveTable({
  fields,
  manifest,
  label,
  reviewedInputId,
  inputs,
  setValue,
  numericDrafts,
  setNumericDraft,
  finishNumericDraft,
  disabled,
}: ManifestInputMatrixProps & { label: string }) {
  if (!fields.length) return null;
  const rows = fields.map((field, index) => ({
    rowNumber: index + 1,
    field,
    value: inputs[field.id],
    readOnly: false,
  }));
  return (
    <WorksheetInputRows
      rows={rows}
      inputs={inputs}
      manifest={manifest}
      reviewedInputId={reviewedInputId}
      numericDrafts={numericDrafts}
      setValue={setValue}
      setNumericDraft={setNumericDraft}
      finishNumericDraft={finishNumericDraft}
      disabled={disabled}
      heading={`${label} · ${fields[0].unit}`}
    />
  );
}

function CostSchedule(props: ManifestInputMatrixProps & { worksheet?: boolean }) {
  const vertical = props.fields
      .filter((field) => /^Vertical drilling unit cost at /i.test(field.label))
      .sort((a, b) => referenceValue(a.label) - referenceValue(b.label)),
    lateral = props.fields
      .filter((field) => /^Lateral drilling unit cost at /i.test(field.label))
      .sort((a, b) => referenceValue(a.label) - referenceValue(b.label)),
    curveIds = new Set([...vertical, ...lateral].map((field) => field.id)),
    otherFields = props.fields.filter((field) => !curveIds.has(field.id));

  return (
    <>
      <p className="subtitle model-input-matrix__intro">
        Enter one unit cost for each vertical-depth and lateral-length reference point.
      </p>
      <div className="model-input-matrix__section">
        <h4 className="model-input-matrix__section-title">Vertical drilling</h4>
        <CostCurveTable {...props} fields={vertical} label="Vertical drilling unit cost" />
      </div>
      <div className="model-input-matrix__section">
        <h4 className="model-input-matrix__section-title">Lateral drilling</h4>
        <CostCurveTable {...props} fields={lateral} label="Lateral drilling unit cost" />
      </div>
      <InputParameterTable {...props} fields={otherFields} heading="Other cost assumptions" />
    </>
  );
}

function referenceValue(label: string) {
  const match = label.match(/\bat\s+([\d,.]+)/i);
  return match ? Number(match[1].replace(/,/g, "")) : 0;
}

function FacilitiesSchedule(props: ManifestInputMatrixProps & { worksheet?: boolean }) {
  const parsed = props.fields.flatMap((field) => {
    const match = field.label.match(/^(Gas|Oil) facilities tier (\d+) — (.+)$/i);
    return match ? [{ field, product: match[1].toLowerCase(), tier: Number(match[2]), component: match[3] }] : [];
  });
  const ungrouped = props.fields.filter((field) => !parsed.some((item) => item.field.id === field.id));

  return (
    <>
      <p className="subtitle model-input-matrix__intro">
        Set annual capacity and capital by tier. Expand a tier to edit its capacity and component costs.
      </p>
      {(["gas", "oil"] as const).map((product) => {
        const productFields = parsed.filter((item) => item.product === product);
        if (!productFields.length) return null;
        const tiers = Array.from(new Set(productFields.map((item) => item.tier))).sort((a, b) => a - b);
        const productName = product === "gas" ? "Gas facilities" : "Oil facilities";
        return (
          <section className="model-input-matrix__section" key={product} aria-label={productName}>
            <h4 className="model-input-matrix__section-title">{productName}</h4>
            <div className="worksheet-tier-list">
              {tiers.map((tier, tierIndex) => {
                const tierFields = productFields.filter((item) => item.tier === tier).map((item) => item.field);
                const capacity = tierFields.find((field) => /design capacity/i.test(field.label));
                const draft = capacity ? props.numericDrafts[capacity.id] : undefined;
                const value = capacity ? draft ?? props.inputs[capacity.id] : undefined;
                const capacityText = value == null || String(value).trim() === ""
                  ? "Capacity not set"
                  : `Capacity ${capacity ? formatInputNumber(capacity, value) : String(value)} ${capacity?.unit ?? ""}`;
                const rows = buildWorksheetInputSections("facilities", tierFields, props.inputs).flatMap((section) => section.rows);
                return (
                  <details className="worksheet-disclosure worksheet-disclosure--tier" key={tier} open={tierIndex === 0}>
                    <summary><span>Tier {tier}</span><span className="worksheet-disclosure__detail">{capacityText}</span></summary>
                    <WorksheetInputRows
                      rows={rows}
                      inputs={props.inputs}
                      manifest={props.manifest}
                      reviewedInputId={props.reviewedInputId}
                      numericDrafts={props.numericDrafts}
                      setValue={props.setValue}
                      setNumericDraft={props.setNumericDraft}
                      finishNumericDraft={props.finishNumericDraft}
                      disabled={props.disabled}
                      heading={`${productName} tier ${tier} assumptions`}
                    />
                  </details>
                );
              })}
            </div>
          </section>
        );
      })}
      <InputParameterTable {...props} fields={ungrouped} heading="Other facilities inputs" />
    </>
  );
}

function Schedule({
  fields,
  reviewedInputId,
  inputs,
  setValue,
  numericDrafts,
  setNumericDraft,
  finishNumericDraft,
  disabled,
  worksheet = false,
}: {
  fields: Field[];
  reviewedInputId?: string | null;
  inputs: InputValues;
  setValue: (id: string, v: string | number | null) => void;
  numericDrafts: Record<string, string>;
  setNumericDraft: (id: string, rawValue: string) => void;
  finishNumericDraft: (id: string, rawValue: string) => void;
  disabled: boolean;
  worksheet?: boolean;
}) {
  const years = Array.from(new Set(fields.map((field) => field.year!))).sort((a, b) => a - b);
  return (
    <>
      <p className="subtitle" style={{ marginBottom: 16 }}>
        Project years match the calculation timeline. Select exactly one
        facilities completion year. Blank numeric schedule cells are treated as zero. Expand a year to edit its activities.
      </p>
      <div className={`worksheet-year-list${worksheet ? " worksheet-year-list--spreadsheet" : ""}`}>
        {years.map((year, yearIndex) => {
          const yearFields = fields.filter((field) => field.year === year).sort((a, b) => (a.scheduleRow ?? 0) - (b.scheduleRow ?? 0));
          const selectedFacilitiesYear = yearFields.some((field) => field.type === "milestone" && inputs[field.id] === "X");
          const rows = buildWorksheetInputSections("schedule", yearFields, inputs).flatMap((section) => section.rows);
          return (
            <details className="worksheet-disclosure worksheet-disclosure--year" key={year} open={yearIndex === 0}>
              <summary><span>Year {year}</span><span className="worksheet-disclosure__detail">{selectedFacilitiesYear ? "Facilities installation year" : `${yearFields.length} activities`}</span></summary>
              <WorksheetInputRows
                rows={rows}
                inputs={inputs}
                reviewedInputId={reviewedInputId}
                numericDrafts={numericDrafts}
                setValue={setValue}
                setNumericDraft={setNumericDraft}
                finishNumericDraft={finishNumericDraft}
                disabled={disabled}
                heading={`Year ${year} activities and inputs`}
              />
            </details>
          );
        })}
      </div>
    </>
  );
}
function Results({
  tab,
  setTab,
  run,
  manifest,
  busy,
  back,
  download,
}: {
  tab: "summary" | "detail" | "inputs";
  setTab: (tab: "summary" | "detail" | "inputs") => void;
  run: Run;
  manifest: Manifest | null;
  busy: boolean;
  back: () => void;
  download: () => void;
}) {
  const workbookResult = run.result && "outputSheets" in run.result ? run.result : null;
  const result = run.result && !("outputSheets" in run.result) ? run.result : null;
  return (
    <>
      <div className="row wrap">
        <button className="btn ghost" onClick={back}>
          <ArrowLeft size={16} />
          Inputs & run history
        </button>
        <button
          className="btn primary"
          disabled={busy || run.status !== "succeeded"}
          onClick={download}
        >
          <Download size={16} />
          Download editable XLSX
        </button>
      </div>
      <div className="eyebrow" style={{ marginTop: 30 }}>
        Saved run · {when(run.created_at)}
      </div>
      <h1 className="title">
        {run.status === "succeeded"
          ? "Your results"
          : run.status === "failed"
            ? "Calculation could not finish"
            : "Calculating your scenario"}
      </h1>
      <p className="subtitle">
        Input revision {run.calculation_revision} · Model{" "}
        {run.calculator_version}
      </p>
      {run.status === "failed" ? (
        <div className="notice">
          Your inputs are safe. Return to the calculation to review them and
          submit a new run. Reference: {run.error_code || "CALCULATION_FAILED"}
        </div>
      ) : workbookResult && manifest ? (
        <section className="card group-card">
          <WorkbookOutputs result={workbookResult} manifest={manifest} />
          <details className="model-submitted-inputs"><summary>Submitted inputs</summary>
            <table className="table"><tbody>{manifest.fields.map((field) => <tr key={field.id}>
              <th>{field.label}{field.year ? ` · Year ${field.year}` : ""}</th>
              <td>{run.inputs[field.id] ?? "—"} {field.unit}</td>
            </tr>)}</tbody></table>
          </details>
        </section>
      ) : !result ? (
        <div role="status" className="notice">
          <span className="loading-spinner" aria-hidden="true" />
          <span>{run.status === "queued"
            ? "Preparing your saved results and Excel file…"
            : "Calculating and preparing your Excel file…"}
            <span className="small" style={{ display: "block" }}>The first run after inactivity may take one to two minutes. Keep this page open; reopening it resumes an interrupted run.</span>
          </span>
        </div>
      ) : (
        <>
          <div className="actions" style={{ marginTop: 24 }}>
            {(["summary", "detail", "inputs"] as const).map((t) => (
              <button
                key={t}
                className={"btn " + (tab === t ? "primary" : "")}
                onClick={() => setTab(t)}
              >
                {t === "summary"
                  ? "Summary"
                  : t === "detail"
                    ? "Annual detail"
                    : "Submitted inputs"}
              </button>
            ))}
          </div>
          {tab === "summary" && (
            <>
              <div className="result-hero">
                <div className="eyebrow">Contractor NPV @ 10%</div>
                <div className="metric-value">
                  {usd(result.metrics.contractorNpv10)}
                </div>
                <p>Baseline · {result.annual.length} project years</p>
              </div>
              <div className="result-grid">
                <Metric
                  label="State NPV @ 10%"
                  value={usd(result.metrics.stateNpv10)}
                />
                <Metric
                  label="Capital investment"
                  value={usd(result.metrics.capitalInvestment)}
                />
                <Metric
                  label="Contractor IRR"
                  value={
                    result.metrics.irr === null
                      ? "Not defined"
                      : (result.metrics.irr * 100).toFixed(1) + "%"
                  }
                />
                <Metric
                  label="Payout"
                  value={
                    result.metrics.payoutYear === null
                      ? "Not reached"
                      : result.metrics.payoutYear === 0
                        ? "No investment deficit"
                        : "Year " + result.metrics.payoutYear
                  }
                />
              </div>
              <CashChart result={result} />
              <section className="card group-card" style={{ marginTop: 20 }}>
                <h3>Sensitivity to your baseline</h3>
                <p className="small">
                  Each multiplier is tested independently at 50% and 150% of
                  your submitted value. Amounts are contractor NPV at 10%, in
                  USD.
                </p>
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Multiplier</th>
                        <th>50%</th>
                        <th>Baseline</th>
                        <th>150%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.sensitivity.map((s) => (
                        <tr key={s.input}>
                          <td>{s.label}</td>
                          <td>{usd(s.low)}</td>
                          <td>{usd(s.baseline)}</td>
                          <td>{usd(s.high)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
          {tab === "detail" && (
            <div className="card table-scroll" style={{ marginTop: 20 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Year</th>
                    <th>Contractor cash flow</th>
                    <th>Cumulative contractor</th>
                    <th>State cash flow</th>
                    <th>Cumulative state</th>
                    <th>Capital costs</th>
                    <th>Operating costs</th>
                  </tr>
                </thead>
                <tbody>
                  {result.annual.map((a) => (
                    <tr key={a.year}>
                      <td>{a.year}</td>
                      {[
                        a.contractor,
                        a.contractorCumulative,
                        a.state,
                        a.stateCumulative,
                        a.capex,
                        a.opex,
                      ].map((v, i) => (
                        <td key={i}>{usd(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tab === "inputs" && (
            <div className="card table-scroll" style={{ marginTop: 20 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Input</th>
                    <th>Submitted value</th>
                    <th>Unit</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(run.inputs || {}).map(([id, v]) => {
                    const f = manifest?.fields.find((f) => f.id === id);
                    return (
                      <tr key={id}>
                        <td>
                          {f?.label || id}
                          {f?.year ? " · Year " + f.year : ""}
                        </td>
                        <td>{v === null || v === "" ? "Blank" : String(v)}</td>
                        <td>{f?.unit}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="small" style={{ marginTop: 20 }}>
            Exports contain editable result values. To recalculate, update the
            inputs and submit a new run.
          </p>
        </>
      )}
    </>
  );
}
function CashChart({ result }: { result: Result }) {
  const series = result.annual,
    all = series.flatMap((a) => [a.contractorCumulative, a.stateCumulative]);
  const min = Math.min(0, ...all),
    max = Math.max(1, ...all),
    y = (v: number) => 170 - ((v - min) / (max - min)) * 140;
  const path = (key: "contractorCumulative" | "stateCumulative") =>
    series
      .map(
        (a, i) =>
          (i ? "L" : "M") +
          (45 + (i * 620) / Math.max(1, series.length - 1)) +
          "," +
          y(a[key]),
      )
      .join(" ");
  return (
    <section className="card chart">
      <h3>
        Cumulative cash flow <span className="small">USD millions</span>
      </h3>
      <svg
        viewBox="0 0 720 205"
        role="img"
        aria-label="Cumulative contractor and state cash flow by project year"
      >
        {[min, (min + max) / 2, max].map((v, i) => (
          <g key={i}>
            <line x1="45" x2="665" y1={y(v)} y2={y(v)} className="chart-grid" />
            <text x="0" y={y(v) + 4} fontSize="10" fill="var(--muted)">
              {(v / 1e6).toFixed(0)}
            </text>
          </g>
        ))}
        <path
          d={path("contractorCumulative")}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="3"
        />
        <path
          d={path("stateCumulative")}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="3"
        />
        <text x="45" y="195" fontSize="11">
          Year 1
        </text>
        <text x="620" y="195" fontSize="11">
          Year {series.length}
        </text>
      </svg>
      <div className="chart-key">
        <span>● Contractor</span>
        <span>● State</span>
      </div>
    </section>
  );
}

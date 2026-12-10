import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Layout } from "./shared/Layout";
import { AuthCallbackPage } from "./shared/AuthCallbackPage";
import { AuthProvider } from "./shared/AuthContext";
import { ProtectedRoute } from "./shared/ProtectedRoute";
import { CapabilityRoute } from "./shared/CapabilityRoute";
import { ConfirmProvider } from "./shared/ConfirmDialog";
import { ErrorBoundary } from "./shared/ErrorBoundary";
import { ExportProvider } from "./shared/ExportContext";
import { AddActionProvider } from "./shared/AddActionContext";
import { DemoModeProvider } from "./shared/DemoModeContext";
import { RadarCycleProvider } from "./shared/RadarCycleContext";
import { HelpProvider } from "./help/HelpContext";
import { RadarPage } from "./radar/RadarPage";
import { ListPage } from "./radar/ListPage";
import { ManagePage } from "./manage/ManagePage";
import { CyclesPage } from "./manage/CyclesPage";
import { ApiPage } from "./manage/ApiPage";
import { SettingsPage } from "./manage/SettingsPage";
import { SegmentsPage } from "./manage/SegmentsPage";
import { GroupsPage } from "./manage/GroupsPage";
import { PersonsPage } from "./manage/PersonsPage";
import { UsersPage } from "./manage/UsersPage";
import { TeamsPage } from "./manage/TeamsPage";
import { StrategicPrioritiesPage } from "./manage/StrategicPrioritiesPage";
import { VisibilityPage } from "./manage/VisibilityPage";
import { ProcessPage } from "./manage/ProcessPage";
import { BackupPage } from "./manage/BackupPage";
import { BrandingPage } from "./manage/BrandingPage";
import { BrandProvider } from "./shared/BrandProvider";
import { ImportPage } from "./manage/ImportPage";
import { TechnologyImportPage } from "./manage/TechnologyImportPage";
import { HelpPagesPage } from "./manage/HelpPagesPage";
import { GuidePage } from "./guide/GuidePage";
import { TreePage } from "./tree/TreePage";
import { FunnelPage } from "./funnel/FunnelPage";
import { LoadingState } from "./shared/LoadingState";

const MethodOverviewPage = lazy(() => import("./funnel/MethodOverviewPage"));
const ProjectPage = lazy(() => import("./funnel/ProjectPage"));
const AssessmentPage = lazy(() => import("./funnel/AssessmentPage"));
const ReviewPage = lazy(() => import("./funnel/ReviewPage"));
const DecisionPage = lazy(() => import("./funnel/DecisionPage"));
const ProposePage = lazy(() => import("./funnel/ProposePage"));
const DecisionSessionPage = lazy(() => import("./funnel/DecisionSessionPage"));
const ProcessEditorPage = lazy(
  () => import("./manage/process-editor/ProcessEditorPage"),
);

/**
 * Routes wrapper that resets the route-level ErrorBoundary on navigation —
 * if the user navigates away from a broken page, the new page renders fresh
 * instead of inheriting the old error.
 */
function LegacyFunnelRedirect() {
  const location = useLocation();
  const target = location.pathname.replace(/^\/funnel/, "/projects");
  return (
    <Navigate to={`${target}${location.search}${location.hash}`} replace />
  );
}

function RoutedContent() {
  const location = useLocation();
  return (
    <ErrorBoundary name="route" resetKey={location.pathname}>
      <Routes>
        <Route path="/" element={<Navigate to="/radar" replace />} />
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/radar" element={<RadarPage />} />
        <Route path="/radar/:slug" element={<RadarPage />} />
        <Route path="/guide" element={<GuidePage />} />
        <Route
          path="/list"
          element={
            <CapabilityRoute capability="canViewList">
              <ListPage />
            </CapabilityRoute>
          }
        />
        {/* Same page, with a technology opened — the list's counterpart to
            /radar/:slug, so a row can be linked to as well as a dot. */}
        <Route
          path="/list/:slug"
          element={
            <CapabilityRoute capability="canViewList">
              <ListPage />
            </CapabilityRoute>
          }
        />
        {/* The tree fetches every registry status so it can tell a label group
            from a Backlog technology, so it sits behind the same capability
            that already gates the list rather than exposing Backlog and
            Archive names to public readers. */}
        <Route
          path="/tree"
          element={
            <CapabilityRoute capability="canViewList">
              <TreePage />
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <FunnelPage />
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/propose"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <ProposePage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/proposals/:id"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <ProposePage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/sessions/:id"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <DecisionSessionPage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/:identifier/assess/:checkpointKey"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <AssessmentPage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/:identifier/review/:attemptId"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <ReviewPage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/:identifier/decide/:checkpointKey"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <DecisionPage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/method"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <MethodOverviewPage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route
          path="/projects/:identifier"
          element={
            <CapabilityRoute capability="canViewFunnel">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <ProjectPage />
                </Suspense>
              </div>
            </CapabilityRoute>
          }
        />
        <Route path="/funnel/*" element={<LegacyFunnelRedirect />} />
        <Route path="/funnel" element={<LegacyFunnelRedirect />} />
        {/* /manage/technologies merged into /list. The redirect is kept on
            the outer path too so any deep link "/manage/technologies?..."
            forwards cleanly. */}
        <Route
          path="/manage/technologies"
          element={<Navigate to="/list" replace />}
        />
        <Route
          path="/manage/process/:key/edit"
          element={
            <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
              <div style={{ height: "100%", overflowY: "auto" }}>
                <Suspense fallback={<LoadingState block />}>
                  <ProcessEditorPage />
                </Suspense>
              </div>
            </ProtectedRoute>
          }
        />
        <Route
          path="/manage"
          element={
            <ProtectedRoute requireRole="writer">
              <ManagePage />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="cycles" replace />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="cycles" element={<CyclesPage />} />
          <Route
            path="segments"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <SegmentsPage />
              </ProtectedRoute>
            }
          />
          <Route path="groups" element={<GroupsPage />} />
          <Route path="persons" element={<PersonsPage />} />
          <Route
            path="process"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <ProcessPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="users"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <UsersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="strategic-priorities"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <StrategicPrioritiesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="teams"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <TeamsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="visibility"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <VisibilityPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="backup"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <BackupPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="branding"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <BrandingPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="help/*"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <HelpPagesPage />
              </ProtectedRoute>
            }
          />
          <Route path="import" element={<ImportPage />} />
          <Route
            path="import-technologies"
            element={
              <ProtectedRoute requireRole="admin" redirectTo="/manage/cycles">
                <TechnologyImportPage />
              </ProtectedRoute>
            }
          />
          <Route path="api" element={<ApiPage />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrandProvider>
        <ExportProvider>
          <AddActionProvider>
            <DemoModeProvider>
              <RadarCycleProvider>
                <ConfirmProvider>
                  <HelpProvider>
                    <ErrorBoundary name="root">
                      <Layout>
                        <RoutedContent />
                      </Layout>
                    </ErrorBoundary>
                  </HelpProvider>
                </ConfirmProvider>
              </RadarCycleProvider>
            </DemoModeProvider>
          </AddActionProvider>
        </ExportProvider>
      </BrandProvider>
    </AuthProvider>
  );
}

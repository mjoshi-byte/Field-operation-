import { useEffect, type ComponentType, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { SessionProvider, useSession } from '@/lib/session';
import { FoShell, StaffShell } from '@/components/shell';
import SignIn from '@/pages/sign-in';
import { FoHome, FoJourney, FoDay, FoFinalQuiz, FoCertificate } from '@/pages/fo/ojt';
import { FoUpdates, FoUpdateDetail, FoQuizzes, FoQuizTake, FoLibrary, FoHistory } from '@/pages/fo/more';
import { StaffOverview, StaffReviews, StaffFos, StaffFoDetail } from '@/pages/staff/main';
import { StaffPeople } from '@/pages/staff/people';
import { StaffChecklist } from '@/pages/staff/checklist';
import { StaffRigMedia } from '@/pages/staff/rig-media';
import { StaffRigPenalties } from '@/pages/staff/rig-penalties';
import { StaffSupervisor, StaffSupervisorQuiz } from '@/pages/staff/supervisor';
import { FoRigMedia } from '@/pages/fo/rig-media';
import { StaffUpdates, StaffQuizzes, StaffLibrary, StaffCertificates } from '@/pages/staff/content';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

const fo = (C: ComponentType) => () => <FoShell><C /></FoShell>;
const staff = (C: ComponentType) => () => <StaffShell><C /></StaffShell>;

const R = {
  foHome: fo(FoHome), foOjt: fo(FoJourney), foDay: fo(FoDay), foFinal: fo(FoFinalQuiz), foCert: fo(FoCertificate),
  foUpdates: fo(FoUpdates), foUpdate: fo(FoUpdateDetail), foQuizzes: fo(FoQuizzes), foQuiz: fo(FoQuizTake), foLib: fo(FoLibrary), foHist: fo(FoHistory), foRig: fo(FoRigMedia),
  st: staff(StaffOverview), stRev: staff(StaffReviews), stFos: staff(StaffFos), stFo: staff(StaffFoDetail),
  stUpd: staff(StaffUpdates), stQuiz: staff(StaffQuizzes), stLib: staff(StaffLibrary), stCert: staff(StaffCertificates), stPeople: staff(StaffPeople), stChecklist: staff(StaffChecklist), stRig: staff(() => <StaffRigMedia />), stRigPen: staff(StaffRigPenalties), stSup: staff(StaffSupervisor), stSupQuiz: staff(StaffSupervisorQuiz),
};

function Router() {
  const { user } = useSession();
  // QA only reviews rig media. **Why:** the user chose QA to approve rig media.
  if (user?.role === 'qa') return <QaRoutes />;
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={SignIn} />
        <Route path="/fo" component={R.foHome} />
        <Route path="/fo/ojt" component={R.foOjt} />
        <Route path="/fo/ojt/final-quiz" component={R.foFinal} />
        <Route path="/fo/ojt/day/:dayNumber" component={R.foDay} />
        <Route path="/fo/certificate" component={R.foCert} />
        <Route path="/fo/updates" component={R.foUpdates} />
        <Route path="/fo/updates/:updateId" component={R.foUpdate} />
        <Route path="/fo/quizzes" component={R.foQuizzes} />
        <Route path="/fo/quizzes/:quizId" component={R.foQuiz} />
        <Route path="/fo/library" component={R.foLib} />
        <Route path="/fo/history" component={R.foHist} />
        <Route path="/fo/rig-media" component={R.foRig} />
        <Route path="/staff" component={R.st} />
        <Route path="/staff/reviews" component={R.stRev} />
        <Route path="/staff/fos" component={R.stFos} />
        <Route path="/staff/fos/:userId" component={R.stFo} />
        <Route path="/staff/updates" component={R.stUpd} />
        <Route path="/staff/quizzes" component={R.stQuiz} />
        <Route path="/staff/library" component={R.stLib} />
        <Route path="/staff/certificates" component={R.stCert} />
        <Route path="/staff/people" component={R.stPeople} />
        <Route path="/staff/checklist" component={R.stChecklist} />
        <Route path="/staff/rig-media" component={R.stRig} />
        <Route path="/staff/rig-penalties" component={R.stRigPen} />
        <Route path="/staff/supervisor" component={R.stSup} />
        <Route path="/staff/supervisor/quizzes/:quizId" component={R.stSupQuiz} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function QaRoutes() {
  const [loc, nav] = useLocation();
  useEffect(() => { if (loc !== '/staff/rig-media') nav('/staff/rig-media', { replace: true }); }, [loc, nav]);
  return <RoutedErrorBoundary>{loc === '/staff/rig-media' ? <StaffRigMedia standalone /> : null}</RoutedErrorBoundary>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <SessionProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
        </SessionProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;

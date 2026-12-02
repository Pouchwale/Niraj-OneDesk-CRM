import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { PageHeader } from '@/components/shared/PageHeader';
import { KpiCard } from '@/components/shared/KpiCard';
import { GlassCard } from '@/components/shared/GlassCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Building2, AlertTriangle, Calendar, IndianRupee, Search, AlertCircle } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { getCompanies, getCompanyStats, type CompanyStats } from '@/lib/companies-api';
import { DueDaysFilter } from '@/components/shared/DueDaysFilter';
import { ViewSwitch, type PaymentsView } from '@/components/shared/attention-ui';
import { companyAttention, countByReason } from '@/lib/attention';
import { customerKeyOf } from '@/lib/customer-accounts';
import { companyRowStats } from '@/lib/row-stats';
import { matchesDueRange, type DueFilterPreset } from '@/lib/due-filter';
import {
  getFollowupStats,
  getOverdueCommitments,
  getFollowupSummaryByCompany,
  type CompanyFollowupSummary,
} from '@/lib/followups-api';
import { useAuth } from '@/features/auth/AuthContext';
import { SetAsideMatches } from '@/components/shared/SetAsideMatches';
import { CompanyDetailPanel } from './CompanyDetailPanel';
import { FollowupHistoryView } from './FollowupHistoryView';
import { CustomerInvoiceTable } from './CustomerInvoiceTable';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { Company, OverduePayment } from '@/lib/types';
import { demoCompanyStore } from '@/lib/demo-companies';
import { isSetAside } from '@/lib/no-followup';
import { normalizeBpCode } from '@/lib/bp-code';
import { getOverduePayments } from '@/lib/overdue-api';
import { SalesPersonFilter } from '@/components/shared/SalesPersonFilter';
import { SALES_PARAM, matchesSalesPerson, salesPersonFinder, salesPersonOptions, withSalesPersons } from '@/lib/sales-person';
import { NoFollowupRegister } from './NoFollowupRegister';
import { BankruptRegister } from '@/features/overdue/components/BankruptRegister';

export function CoordinatorCompaniesPage() {
  const { user } = useAuth();
  
  const [companies, setCompanies] = useState<Company[]>([]);
  /** For the Set aside tab (a decision reaches the customer's ageing row too) and the sales persons. */
  const [overduePayments, setOverduePayments] = useState<OverduePayment[]>([]);
  const [companyStats, setCompanyStats] = useState<CompanyStats | null>(null);
  const [overdueCommitments, setOverdueCommitments] = useState<any[]>([]);
  const [followupSummary, setFollowupSummary] = useState<Map<string, CompanyFollowupSummary>>(new Map());
  const [isLoading, setIsLoading] = useState(true);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  /** The invoice clicked under a customer, if one was. */
  const [focusInvoiceId, setFocusInvoiceId] = useState<string | null>(null);
  const [startFollowup, setStartFollowup] = useState(false);
  /** Bumped when a follow-up is saved, so the history tab re-reads. */
  const [historyKey, setHistoryKey] = useState(0);

  // Notifications link straight to an account with ?company=<id>. Only an
  // account on this coordinator's own list is opened; anything else is ignored
  // rather than leaking a record they are not assigned.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedCompanyId = searchParams.get('company');
  useEffect(() => {
    if (!linkedCompanyId || companies.length === 0) return;
    if (companies.some((c) => c.id === linkedCompanyId)) setSelectedCompanyId(linkedCompanyId);
  }, [linkedCompanyId, companies]);

  const closePanel = () => {
    setSelectedCompanyId(null);
    setFocusInvoiceId(null);
    setStartFollowup(false);
    if (linkedCompanyId) {
      const next = new URLSearchParams(searchParams);
      next.delete('company');
      setSearchParams(next, { replace: true });
    }
  };

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  /*
   * In the URL, as on the leader's version of this page: her "Past 90 days"
   * card counts critical invoices, and clicking it has to open those invoices
   * and no others. A card that cannot be checked in one click is a card she
   * has no reason to believe.
   */
  const statusFilter = searchParams.get('status') || 'all';
  const setStatusFilter = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next && next !== 'all') params.set('status', next);
    else params.delete('status');
    setSearchParams(params, { replace: true });
  };
  /** "Payment due" window: preset or a range the coordinator defined. */
  const [dueFilter, setDueFilter] = useState<DueFilterPreset | null>(null);
  // The window lives in the URL, so a dashboard card or Robi can open the
  // "Critical & closing in" list directly and a reload keeps it.
  const view: PaymentsView = searchParams.get('view') === 'attention' ? 'attention' : 'all';
  const setView = (next: PaymentsView) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'attention') params.set('view', 'attention');
    else params.delete('view');
    setSearchParams(params, { replace: true });
  };

  /** The sales persons ticked, in the URL as well. */
  const salesKey = JSON.stringify(searchParams.getAll(SALES_PARAM));
  const salesFilter = useMemo<string[]>(() => JSON.parse(salesKey), [salesKey]);
  const setSalesFilter = (next: string[]) => setSearchParams(withSalesPersons(searchParams, next), { replace: true });
  const salesPersonFor = useMemo(() => salesPersonFinder(overduePayments), [overduePayments]);

  const loadData = useCallback(async () => {
    if (!user?.id) return;
    setIsLoading(true);
    try {
      // Scope the query to this coordinator rather than fetching every company.
      const [myCompanies, myStats, myOverdueCommitments, mySummary, myOverdue] = await Promise.all([
        getCompanies(user.id),
        // The same figures the leader's Active Payments cards use, scoped to
        // this coordinator, so the two screens never disagree about a number.
        getCompanyStats(user.id),
        getOverdueCommitments(user.id),
        getFollowupSummaryByCompany(user.id),
        getOverduePayments(user.id),
      ]);
      setCompanies(myCompanies);
      setOverduePayments(myOverdue);
      setCompanyStats(myStats);
      setOverdueCommitments(myOverdueCommitments);
      setFollowupSummary(mySummary);
    } catch (error) {
      console.error('Failed to load coordinator data:', error);
    } finally {
      setIsLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Read straight from the shared stats so "Overdue" counts critical accounts
  // and "Outstanding" leaves out paid ones, exactly as the leader's cards do.
  const stats = useMemo(
    () => ({
      total: companyStats?.total ?? companies.length,
      overdue: (companyStats?.overdue ?? 0) + (companyStats?.critical ?? 0),
      followupsToday: companyStats?.followupsDueToday ?? 0,
      totalOutstanding: companyStats?.totalOutstanding ?? 0,
      // Held out of the figure above, and shown beneath it.
      noFollowup: companyStats?.noFollowup ?? 0,
      noFollowupAmount: companyStats?.noFollowupAmount ?? 0,
    }),
    [companyStats, companies.length]
  );

  const filteredCompanies = useMemo(() => {
    return companies.filter(company => {
      // Searchable by invoice number too: with one row per invoice it is the
      // quickest way to find the row a customer is asking about on the phone.
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        company.name.toLowerCase().includes(q) ||
        Boolean(company.invoice_no && company.invoice_no.toLowerCase().includes(q)) ||
        Boolean(company.contact_person && company.contact_person.toLowerCase().includes(q));
      /*
       * Paid invoices - the Excel file no longer carries them, and the file is
       * the truth - and set-aside ones never appear here: this module is what
       * is still to be collected.
       */
      const matchesStatus =
        !isSetAside(company) &&
        company.status !== 'paid' &&
        (statusFilter === 'all' || company.status === statusFilter);
      // Payment-due window: days from today to the due date.
      const matchesDue = !dueFilter || matchesDueRange(company.due_date, dueFilter);
      // The second window: critical, turning critical, or due this week.
      const matchesView = view === 'all' || companyAttention(company) !== null;
      return matchesSearch && matchesStatus && matchesDue && matchesView;
    });
  }, [companies, searchQuery, statusFilter, dueFilter, view]);

  // The table groups these by customer and puts the most urgent first in the second window.
  const displayRows = useMemo(
    () => filteredCompanies.filter((c) => matchesSalesPerson(salesPersonFor(c.sap_bp_code), salesFilter)),
    [filteredCompanies, salesPersonFor, salesFilter]
  );
  const salesChoices = useMemo(
    () => salesPersonOptions(filteredCompanies, (c) => salesPersonFor(c.sap_bp_code), (c) => c.total_amount || 0),
    [filteredCompanies, salesPersonFor]
  );
  const customerCount = useMemo(() => new Set(displayRows.map(customerKeyOf)).size, [displayRows]);
  const brokenPromiseIds = useMemo(
    () => new Set(overdueCommitments.filter((c) => c.entity_type === 'company').map((c) => c.entity_id as string)),
    [overdueCommitments]
  );
  const attentionCounts = useMemo(() => countByReason(companies, companyAttention), [companies]);
  const attentionTotal = attentionCounts.critical + attentionCounts.overdue + attentionCounts.due_soon;

  // Whenever anything narrows the list, the cards describe the list, with the
  // same rules the unfiltered figures use. Follow-ups due is not a row figure.
  // The size of the working list, which is what "all" now shows.
  const workingCount = useMemo(
    () => companies.filter((c) => c.status !== 'paid' && !isSetAside(c)).length,
    [companies]
  );

  const isNarrowed = view === 'attention' || !!searchQuery || statusFilter !== 'all' || !!dueFilter || salesFilter.length > 0;
  const shown = useMemo(() => {
    if (!isNarrowed) return stats;
    const rows = companyRowStats(displayRows);
    return {
      ...stats,
      total: rows.total,
      overdue: rows.overdue + rows.critical,
      totalOutstanding: rows.totalOutstanding,
      noFollowup: rows.noFollowup,
      noFollowupAmount: rows.noFollowupAmount,
    };
  }, [isNarrowed, displayRows, stats]);

  const hasOverdueCommitments = overdueCommitments.length > 0;

  // Customers, not records, as on the leader's registers.
  const setAsideCount = useMemo(() => {
    const seen = new Set<string>();
    for (const c of companies) if (isSetAside(c)) seen.add(normalizeBpCode(c.sap_bp_code) ?? `company:${c.id}`);
    for (const p of overduePayments) if (isSetAside(p)) seen.add(normalizeBpCode(p.bp_code) ?? `ageing:${p.id}`);
    return seen.size;
  }, [companies, overduePayments]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Active Payments"
        subtitle="Track payments and follow-ups for the accounts assigned to you"
      />

      <Tabs defaultValue="accounts" className="space-y-6">
        <TabsList>
          <TabsTrigger value="accounts">My Accounts</TabsTrigger>
          <TabsTrigger value="history">My Follow-ups</TabsTrigger>
          <TabsTrigger value="set-aside" data-testid="tab-set-aside">
            Set aside
            {setAsideCount > 0 && (
              <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 text-xs text-amber-700 dark:text-amber-400">
                {setAsideCount}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="history" className="outline-none">
          {/* Pinned to this coordinator: her own trail, across every account. */}
          {user && <FollowupHistoryView coordinatorId={user.id} refreshKey={historyKey} hideSetAside />}
        </TabsContent>

        {/*
          Accounts set aside leave every list, so without this a coordinator who
          marked one by mistake could not find it again to undo it. Their own
          accounts only; they undo only what they decided, and delete nothing.
        */}
        <TabsContent value="set-aside" className="space-y-6 outline-none">
          <NoFollowupRegister
            companies={companies}
            overduePayments={overduePayments}
            currentUserId={user?.id}
            canManageTeam={false}
            onChanged={loadData}
          />
          <BankruptRegister
            payments={overduePayments}
            companies={companies}
            currentUserId={user?.id}
            canManageTeam={false}
            onChanged={loadData}
          />
        </TabsContent>

        <TabsContent value="accounts" className="space-y-6 outline-none">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          title="My Customers"
          value={customerCount.toString()}
          icon={Building2}
          delta={`${shown.total} open invoices`}
          deltaType="neutral"
        />
        <KpiCard
          title="Overdue + Critical Invoices"
          value={shown.overdue.toString()}
          icon={AlertTriangle}
          delta="Needs attention"
          deltaType="down"
        />
        <KpiCard
          title="Follow-ups Due"
          value={stats.followupsToday.toString()}
          icon={Calendar}
          delta="Reminders that have come due"
          deltaType="neutral"
        />
        <KpiCard
          title="Outstanding Amount"
          value={formatCurrency(shown.totalOutstanding)}
          // Set-aside money is out of this figure and listed only in its register.
          icon={IndianRupee}
          delta="Across your active payments"
          deltaType="neutral"
        />
      </div>

      {hasOverdueCommitments && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-rose-500/10 border border-rose-500/20 text-rose-500 rounded-lg p-4 flex items-center space-x-3"
        >
          <AlertCircle className="h-5 w-5 flex-shrink-0" />
          <p className="text-sm font-medium">
            ⚠️ You have {overdueCommitments.length} overdue commitments that need attention
          </p>
        </motion.div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <ViewSwitch value={view} onChange={setView} allCount={workingCount} attentionCount={attentionTotal} />
        {view === 'attention' && (
          <p className="text-xs text-muted-foreground">
            {attentionCounts.critical} critical · {attentionCounts.overdue} overdue · {attentionCounts.due_soon} due this week
          </p>
        )}
        {isNarrowed && (
          <p className="text-xs text-muted-foreground sm:ml-auto" data-testid="showing-line">
            Showing {customerCount} customers · {displayRows.length} of {workingCount} invoices · the cards above describe what is shown
          </p>
        )}
      </div>

      <GlassCard className="p-4 flex flex-col space-y-4">
        <div className="flex flex-col sm:flex-row gap-4 justify-between items-center">
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search accounts..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-end">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[160px]">
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="upcoming">Upcoming</SelectItem>
                <SelectItem value="current">Current</SelectItem>
              </SelectContent>
            </Select>
            <DueDaysFilter value={dueFilter} onChange={setDueFilter} userId={user?.id} />
            <SalesPersonFilter
              value={salesFilter}
              onChange={setSalesFilter}
              options={salesChoices}
              rowNoun="invoice"
              note={"From the CRM OverDue sheet, by BP code (the last name it gave). Customers never listed there are under \"No sales person\"."}
            />
          </div>
        </div>

        {/* A search for one of their customers that is set aside says who did it and why. */}
        <SetAsideMatches query={searchQuery} companies={companies} canResume={false} />

        <div className="rounded-md border border-border/50">
          <CustomerInvoiceTable
            invoices={displayRows}
            allInvoices={companies}
            view={view}
            resetKey={[view, searchQuery, statusFilter, salesKey, JSON.stringify(dueFilter)].join('|')}
            search={searchQuery}
            showOwner={false}
            followupSummary={followupSummary}
            brokenPromiseIds={brokenPromiseIds}
            onOpen={(invoice, focus) => {
              setFocusInvoiceId(focus ? invoice.id : null);
              setStartFollowup(!focus);
              setSelectedCompanyId(invoice.id);
            }}
          />
        </div>
      </GlassCard>
        </TabsContent>
      </Tabs>

      {selectedCompanyId && (
        <CompanyDetailPanel
          company={companies.find(c => c.id === selectedCompanyId) || null}
          focusInvoiceId={focusInvoiceId}
          startFollowup={startFollowup}
          open={!!selectedCompanyId}
          onClose={closePanel}
          currentUserId={user?.id}
          isAdmin={false}
          onFollowupSaved={() => { loadData(); setHistoryKey((k) => k + 1); }}
          onChanged={() => { loadData(); setHistoryKey((k) => k + 1); }}
        />
      )}
    </div>
  );
}

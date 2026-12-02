/**
 * The reminder's table takes the credits off like SAP (1 Dec 2026). The user's
 * two examples: V P Bedekar's table said 27,25,222 where SAP and the CRM's own
 * screen said 27,06,908, and Sapiens' said 5,88,820 for 5,16,016.
 */

import { describe, expect, it } from 'vitest'

import { draftWithTable, parseDraft } from '@/features/assistant/email-draft'
import { creditKey, customerReminderAmount, pickedCredits, sapFigures, type ActiveCredit } from './active-credits'
import { groupCustomers, pickedInvoices } from './customer-accounts'
import { invoiceTable, invoiceTableHtml, invoiceTableText } from './customer-statement'
import { buildInvoiceTablePdf, loadPdfTools } from './customer-statement-pdf'
import { renderMessage } from './message-templates'
import type { Company } from './types'

const TODAY = '2026-12-01'

type Row = [no: string, date: string, due: string, gross: number, pending: number, type?: string]
const invoices = (code: string, name: string, rows: Row[]): Company[] =>
  rows.map(([no, date, due, gross, pending, type = 'AR Invoice']) => ({
    id: `${code}-${no}`, sap_bp_code: code, name, invoice_no: no, invoice_date: date, due_date: due, total_amount: pending,
    status: due < TODAY ? 'overdue' : 'current', assigned_coordinator_id: 'c', no_followup_at: null, bankrupt_declared_at: null,
    extra_fields: { 'Transaction Type': type, 'Gross Amount': String(gross) },
  }) as unknown as Company)
const credit = (bp_code: string, type: string, ref_no: string, date: string, gross: number, pending: number): ActiveCredit =>
  ({ bp_code, customer_name: '', type, ref_no, date, due_date: date, basic: gross, tds: 0, gross, pending })

const OVERDUE: Row[] = [
  ['2964', '2025-09-02', '2025-10-17', 1829, 1829], ['3918', '2025-11-01', '2025-12-16', 148112, 67],
  ['1983', '2026-08-05', '2026-09-19', 526593, 386593], ['2182', '2026-08-18', '2026-10-02', 159365, 159365],
  ['2214', '2026-08-20', '2026-10-04', 14160, 14160], ['2387', '2026-08-31', '2026-10-15', 156610, 156610],
  ['2386', '2026-08-31', '2026-10-15', 9912, 9912], ['2451', '2026-09-02', '2026-10-17', 71496, 71496],
  ['2480', '2026-09-05', '2026-10-20', 221327, 221327], ['2500', '2026-09-07', '2026-10-22', 21240, 21240],
  ['2504', '2026-09-07', '2026-10-22', 113286, 113286], ['2594', '2026-09-11', '2026-10-26', 103120, 103120],
  ['2595', '2026-09-11', '2026-10-26', 125624, 125624], ['2610', '2026-09-12', '2026-10-27', 260663, 260663],
  ['2694', '2026-09-17', '2026-11-01', 215698, 202529], ['2751', '2026-09-21', '2026-11-05', 79579, 79579],
  ['2750', '2026-09-21', '2026-11-05', 589764, 589764], ['2772', '2026-09-22', '2026-11-06', 208058, 208058],
]
const NOT_DUE: Row[] = [
  ['3473', '2026-11-03', '2026-12-18', 118649, 118649], ['3518', '2026-11-05', '2026-12-20', 148255, 148255],
  ['3599', '2026-11-17', '2027-01-01', 249787, 249787], ['3678', '2026-11-24', '2027-01-08', 348377, 348377],
  ['3679', '2026-11-24', '2027-01-08', 95077, 95077],
]
const BEDEKAR = invoices('C1235', 'V P Bedekar And Sons Pvt Ltd', [...OVERDUE, ...NOT_DUE])
const PAYMENT_913 = credit('C1235', 'Incoming Payment', '913', '2024-11-14', -243509, -18314)

describe('V P Bedekar’s table', () => {
  const [customer] = groupCustomers(BEDEKAR, TODAY)
  const credits = [PAYMENT_913]

  it('is SAP’s 27,06,908 overdue with the 18 overdue invoices and the payment ticked, not 27,25,222', () => {
    const ids = [...OVERDUE.map(([no]) => `C1235-${no}`), creditKey(PAYMENT_913)]
    const some = pickedInvoices(customer, ids, TODAY)!
    const ticked = pickedCredits(credits, ids)
    const table = invoiceTable(some, ticked, TODAY)
    expect(table.rows).toHaveLength(19)
    expect(table.rows[0]).toEqual(['Incoming Payment 913', '14-Nov-2024', '-', '-', '-243509.00', '-18314.00'])
    expect([table.gross, table.pending, table.overdue]).toEqual(['2782927.00', '2706908.00', '2706908.00'])
    expect(customerReminderAmount(some, ticked)).toBe(2706908)
  })

  it('has the customer screen’s totals with everything ticked: 37,43,072, 36,67,053 and 27,06,908', () => {
    const table = invoiceTable(customer, credits, TODAY)
    const screen = sapFigures(customer, credits)
    expect([table.gross, table.pending, table.overdue]).toEqual(['3743072.00', '3667053.00', '2706908.00'])
    expect([screen.totals.gross, screen.outstanding, screen.overdue]).toEqual([3743072, 3667053, 2706908])
  })

  it('leaves the payment out of the lines and the totals when it is unticked', () => {
    const ids = customer.invoices.map((i) => i.id)
    expect(pickedCredits(credits, ids)).toEqual([])
    const table = invoiceTable(customer, pickedCredits(credits, ids), TODAY)
    expect(table.rows).toHaveLength(23)
    expect([table.pending, table.overdue]).toEqual(['3685367.00', '2725222.00'])
  })

  it('says the same in the text, the lined table, the PDF and Robi’s email', async () => {
    const text = invoiceTableText(customer, credits, TODAY)
    expect(text).toContain('Incoming Payment 913 | 14-Nov-2024 | - | - | -243509.00 | -18314.00')
    expect(text).toContain('Total | - | - | - | 3743072.00 | 3667053.00')
    expect(text).toContain('Total Overdue: 2706908.00')
    const html = invoiceTableHtml(customer, credits, TODAY)
    expect(html).toMatch(/Total Overdue<\/td>.*>2706908\.00<\/td>/)
    const pdf = buildInvoiceTablePdf(customer, credits, await loadPdfTools(), TODAY).output()
    for (const figure of ['Incoming Payment 913', '-18314.00', '3743072.00', '3667053.00', '2706908.00']) {
      expect(html).toContain(figure)
      expect(pdf).toContain(`(${figure})`)
    }
    const other = credit('C9999', 'Journal Entry', '1', '2026-01-01', -5, -5)
    const draft = draftWithTable(parseDraft('Code: C1235\nTo: V P Bedekar\nSubject: Hi\n\nDear Sir,'), BEDEKAR, [PAYMENT_913, other])
    expect(draft.table).toContain('Total | - | - | - | 3743072.00 | 3667053.00')
    expect(draft.html).toContain('Incoming Payment 913')
    expect(draft.table).not.toContain('Journal Entry 1')
  })

  it('keeps the payment ticked when a sync uses up part of it', () => {
    expect(creditKey({ ...PAYMENT_913, pending: -100 })).toBe(creditKey(PAYMENT_913))
    expect(creditKey({ ...PAYMENT_913, ref_no: '914' })).not.toBe(creditKey(PAYMENT_913))
  })
})

describe('other customers', () => {
  it('Sapiens: SAP’s Gross 11,50,498 and Pending 5,16,016', () => {
    const [sapiens] = groupCustomers(
      invoices('C1801', 'Sapiens Labs', [
        ['683', '2025-05-07', '2025-05-07', 73610, 191], ['23', '2026-03-20', '2026-03-20', 72804, 72804],
        ['1511', '2026-07-07', '2026-08-06', 967267, 406204], ['1512', '2026-07-07', '2026-08-06', 100955, 100955],
        ['2047', '2026-08-09', '2026-09-08', 8666, 8666],
      ]),
      TODAY
    )
    const credits = [
      credit('C1801', 'Incoming Payment', '1590', '2026-07-25', -71570, -71570),
      credit('C1801', 'Journal Entry', '31523', '2026-07-25', -1234, -1234),
    ]
    const table = invoiceTable(sapiens, credits, TODAY)
    expect(table.rows.map((r) => r[0])).toEqual(['683', '23', '1511', '1512', 'Incoming Payment 1590', 'Journal Entry 31523', '2047'])
    expect([table.gross, table.pending, table.overdue]).toEqual(['1150498.00', '516016.00', '516016.00'])
  })

  it('a payment with money still to adjust keeps SAP’s minus Gross and says what it is', () => {
    const [one] = groupCustomers(invoices('C1124', 'Willowood', [['1287', '2026-10-01', '2026-10-01', -1427596.81, 1221.88, 'Incoming Payment']]), TODAY)
    const table = invoiceTable(one, [], TODAY)
    expect(table.rows[0]).toEqual(['Incoming Payment 1287', '01-Oct-2026', '01-Oct-2026', '61', '-1427596.81', '1221.88'])
    expect(table.gross).toBe('-1427596.81')
  })

  it('credits larger than the overdue: 0 overdue, and no payment is asked for', () => {
    const [big] = groupCustomers(invoices('C1751', 'Vasant', [['1', '2026-10-01', '2026-11-01', 92, 92], ['2', '2026-11-01', '2026-12-31', 30503, 30503]]), TODAY)
    const credits = [credit('C1751', 'Journal Entry', '9', '2026-10-05', -405, -405)]
    const table = invoiceTable(big, credits, TODAY)
    expect([table.pending, table.overdue]).toEqual(['30190.00', '0.00'])
    expect(customerReminderAmount(big, credits)).toBe(0)
    // Without the credit it asks for the overdue 92, never the 30,595 that is mostly not due.
    expect(customerReminderAmount(big, [])).toBe(92)
  })

  it('nothing overdue yet: asks for what is left after credits, never less than nothing', () => {
    const [early] = groupCustomers(invoices('C1', 'Early', [['1', '2026-11-20', '2026-12-31', 1000, 1000]]), TODAY)
    expect(customerReminderAmount(early, [credit('C1', 'AR Credit Memo', '2', '2026-11-25', -300, -300)])).toBe(700)
    expect(customerReminderAmount(early, [credit('C1', 'AR Credit Memo', '2', '2026-11-25', -3000, -3000)])).toBe(0)
    expect(invoiceTable(early, [], TODAY).overdue).toBeNull()
  })

  it('the account details message has the table and no amount, date or request to pay', () => {
    const message = renderMessage('account_statement', {
      customerName: 'Vasant', amount: 0, dueDate: '2026-11-01', daysOverdue: 30, coordinatorName: 'Diya', invoiceTable: '[Invoice table]',
    })
    expect(message.emailBody).toContain('[Invoice table]')
    for (const text of [message.subject, message.emailBody, message.whatsappBody]) {
      expect(text).not.toMatch(/₹|overdue|pending|\bdue\b|\{\{/i)
    }
  })
})

/**
 * Who is who between the CRM and the GPP User Master portal (30 Nov 2026), as
 * the user approved it from the name review list. People are linked by
 * employee code, never by first name, so a name the portal changes is followed.
 *
 *   name          the portal's full name on 30 Nov 2026 (staff-names.ts keeps it up to date)
 *   accountId     their CRM account, when they have one
 *   crmName       the account's name before the portal names: what OTIF, Excel
 *                 and the other files still write, so it goes on matching them
 *   coordinatorAs other spellings saved as a coordinator
 *   salesAs       spellings saved as a sales person or sales employee
 */

export interface StaffLink {
  code: string
  name: string
  accountId?: string
  crmName?: string
  coordinatorAs?: readonly string[]
  salesAs?: readonly string[]
}

export const STAFF_LINKS: readonly StaffLink[] = [
  { code: 'GP3.997', name: 'Aniketa Vinodbhai Parmar', accountId: 'coord-6', crmName: 'Aniketa Jadav', coordinatorAs: ['Aniketa'] },
  { code: 'GP3.975', name: 'Avani Hitendrakumar Bhavsar', accountId: 'coord-11', crmName: 'Avani Patel' },
  { code: 'GP3.711', name: 'Devyani Chandrasingh Vaghela', accountId: 'coord-3', crmName: 'Devyani Vaghela', coordinatorAs: ['Devyani'], salesAs: ['Devyani', 'Devyani Vaghela'] },
  { code: 'GP3.1196', name: 'Disha Ashishbhai Acharya', accountId: 'user-mu6lihq4-pcxcy', crmName: 'Disha Acharya' },
  { code: 'GP3.1315', name: 'Dishaben Krimal Chaudhary', accountId: 'coord-8', crmName: 'Disha Chaudhary', salesAs: ['Disha Chaudhary'] },
  { code: 'GP3.967', name: 'Diyaben Mukeshkumar Prajapati', accountId: 'coord-2', crmName: 'Diya Prajapati', coordinatorAs: ['Diya'], salesAs: ['Diya Prajapati'] },
  { code: 'GP3.1132', name: 'Foram Kanubhai Prajapati', accountId: 'coord-4', crmName: 'Foram Prajapati', coordinatorAs: ['Foram'], salesAs: ['Foram', 'Foram Prajapati'] },
  { code: 'GP3.861', name: 'Krina Bachubhai Shah', accountId: 'coord-7', crmName: 'Krina Shah' },
  { code: 'GP3.1134', name: 'Krupa Harshadbhai Patel', accountId: 'coord-5', crmName: 'Krupa Patel', coordinatorAs: ['Krupa'], salesAs: ['Krupa', 'Krupa Patel'] },
  { code: 'GP3.236', name: 'Nikiben Babubhai Patel', accountId: 'admin-1', crmName: 'Niki Patel', coordinatorAs: ['Niki'], salesAs: ['Niki', "Niki Ma'am", 'Niki Patel'] },
  { code: 'GP3.639', name: 'Pragati Rajeshkumar Patel', accountId: 'coord-1', crmName: 'Pragati Patel', coordinatorAs: ['Pragati'], salesAs: ['Pragati', 'Pragati Patel'] },
  { code: 'GP3.640', name: 'Vishva Shaileshkumar Vyas', accountId: 'coord-9', crmName: 'Vishva Vyas', coordinatorAs: ['Vishwa Vyas'] },
  { code: 'GP3.289', name: 'Apurva Shah', salesAs: ['Apurva Sir'] },
  { code: 'GP3.1000', name: 'Astha Dilipkumar Ramchadani', salesAs: ["Aastha ma'am", 'Aastha Ramchandani', 'Astha'] },
  { code: 'GP3.248', name: 'Bhakti Shah', salesAs: ['Bhakti', "Bhakti Ma'am"] },
  { code: 'GP3.536', name: 'Kevin Maheshbhai Sudra', salesAs: ['Kevin Bhai', 'Kevin Sudra'] },
  { code: 'GP3.1098', name: 'Lovjeet Narpat Singh Bhati', salesAs: ['Lovejeet Bhaati'] },
  { code: 'GP3.538', name: 'Mohil Shreyashbhai Doshi', salesAs: ['Mohil', 'Mohil Bhai', 'Mohil Doshi'] },
  { code: 'GP3.249', name: 'Navya Rupawat', salesAs: ['Navya', "Navya ma'am"] },
  { code: 'GP3.539', name: 'Nidhi Shriram Ratnakar', salesAs: ["Nidhi Ma'am", 'Nidhi Ratnakar'] },
  { code: 'GP3.976', name: 'Nishank Pradip Yadav', salesAs: ['Nishank Bhai'] },
  { code: 'GP3.541', name: 'Pankaj Jagdishbhai Doriya', salesAs: ['Pankaj bhai', 'Pankaj Doriya'] },
  { code: 'GP3.267', name: 'Parag S. Sharma', salesAs: ['Parag bhai', 'Parag Sharma', 'Paragbhai'] },
  { code: 'GP3.1251', name: 'Parth Dipakkumar Fulvani', salesAs: ['Parth Fulvani'] },
  { code: 'GP3.1279', name: 'Prasenjit Banerji', salesAs: ['Prasanjit sir', 'Prasenjet sir', 'Prasenjit sir'] },
  { code: 'GP3.448', name: 'Ramnesh Govindan Nair', salesAs: ['Ramnesh Bhai', 'Ramnesh Nair', 'Ramneshbhai'] },
  { code: 'GP3.999', name: 'Ruchi Pratik Sagoi', salesAs: ["Ruchi Ma'am"] },
  { code: 'GP3.290', name: 'Sanjeev Rajput', salesAs: ['Sanjeevbhai', 'Shanjeev bhai'] },
  { code: 'GP3.Admin-1', name: 'Shail Patel', salesAs: ['Shail sir'] },
  { code: 'GP3.367', name: 'Shailesh Nanjibhai Prajapati', salesAs: ['Shailesh Bhai', 'Shailesh Prajapati'] },
  { code: 'GP3.846', name: 'Shivani Sureshchandra Patel', salesAs: ['Shivani', "Shivani ma'am", 'Shivani Patel'] },
  { code: 'GP3.Admin-2', name: 'Swarup Rajgor', salesAs: ['Swarup Sir'] },
  { code: 'GP3.292', name: 'Urvesh Dave', salesAs: ['Urvish Bhai', 'Urvish Dave'] },
  { code: 'GP3.268', name: 'Vaishali Chokshi', salesAs: ["Vaishali Ma'am"] },
]

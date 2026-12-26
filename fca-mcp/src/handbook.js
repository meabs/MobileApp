import { SourceError } from './http.js';

// The parts of the Handbook that bear on looking after personal customers.
export const SOURCEBOOKS = {
  PRIN: 'Principles for Businesses, including the Consumer Duty in PRIN 2A',
  BCOBS: 'Banking', COBS: 'Investments and pensions', CONC: 'Consumer credit',
  MCOB: 'Mortgages', ICOBS: 'Insurance', FPCOB: 'Funeral plans',
  DISP: 'Complaints', COMP: 'Compensation', COCON: 'Conduct of staff',
  SYSC: 'Systems and controls', GEN: 'General provisions', PERG: 'What needs authorisation',
  FCG: 'Financial crime guide',
};

/** Turns "PRIN 2A.2.14R" into the official page for PRIN 2A.2. */
export function ruleLink(reference) {
  const m = /^([A-Z]+)\s*(\d+[A-Z]?)(?:\.(\d+[A-Z]?)(?:\.\d+[A-Z]*)?)?$/.exec(String(reference).trim().toUpperCase());
  if (!m || !Object.hasOwn(SOURCEBOOKS, m[1])) {
    throw new SourceError(`That is not a rule reference this server knows. Use a form such as "PRIN 2A.2", from: ${Object.keys(SOURCEBOOKS).join(', ')}.`);
  }
  const [, book, chapter, section] = m;
  const page = `${book}${chapter}`.toLowerCase();
  return {
    reference: String(reference).trim().toUpperCase(),
    sourcebook: SOURCEBOOKS[book],
    url: `https://handbook.fca.org.uk/handbook/${page}${section ? `/${page}s${section.toLowerCase()}` : ''}`,
    text_available: false,
    note: 'This server has not read the rule or confirmed that it exists. Give the link, and do not quote or paraphrase the rule as if it had been read here.',
  };
}

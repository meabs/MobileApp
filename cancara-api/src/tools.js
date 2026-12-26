import { TOPICS } from '../../fca-mcp/src/guidance.js';
import { SOURCEBOOKS } from '../../fca-mcp/src/handbook.js';

// What Gemini may ask the app to do in a chat. Every one of these runs in the app; the four lookups call back here.
// The app no longer sends definitions, so a change to one of its tools has to be made here too.
const appTools = [
  {name: 'report_plan', description: "Shows the person the steps of a bank task before you start.",
    parametersJsonSchema: {"type":"object","properties":{"steps":{"type":"array","items":{"type":"string"}}},"required":["steps"]}},
  {name: 'look', description: "Reads the demo bank screen: its text and every button and field.",
    parametersJsonSchema: {"type":"object","properties":{},"required":[]}},
  {name: 'do', description: "Taps and types in the demo bank, in order, then reads the screen.",
    parametersJsonSchema: {"type":"object","properties":{"actions":{"type":"array","items":{"type":"object","properties":{"tap":{"type":"string"},"type":{"type":"string"},"into":{"type":"string"}}}}},"required":["actions"]}},
  {name: 'show_spending', description: "Turns the horse into bars of last month’s spending by kind.",
    parametersJsonSchema: {"type":"object","properties":{},"required":[]}},
  {name: 'check_market', description: "Reads the simulated market, the portfolio, the goals, the control level and the suggestions the app worked out.",
    parametersJsonSchema: {"type":"object","properties":{},"required":[]}},
  {name: 'show_portfolio', description: "Turns the horse into bars of the portfolio by kind of investment.",
    parametersJsonSchema: {"type":"object","properties":{},"required":[]}},
  {name: 'make_change', description: "Carries out one of the app’s suggestions by its id. The app decides whether it may, must ask, or is refused.",
    parametersJsonSchema: {"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}},
  {name: 'add_goal', description: "Adds a savings or investing goal after the person approves it.",
    parametersJsonSchema: {"type":"object","properties":{"name":{"type":"string"},"target":{"type":"number"},"by":{"type":"string","description":"YYYY-MM"},"monthly":{"type":"number"}},"required":["name","target","by"]}},
  {name: 'undo_change', description: "Takes back a change made earlier, when the person asks for it or their correction makes it wrong.",
    parametersJsonSchema: {"type":"object","properties":{"title":{"type":"string","description":"The change to take back, or leave out for the latest"}},"required":[]}},
  {name: 'plan_month', description: "Thinks the person’s monthly plan through again with a wish of theirs, then shows it for one yes.",
    parametersJsonSchema: {"type":"object","properties":{"wish":{"type":"string"}},"required":["wish"]}},
  {name: 'horse_power', description: "Hands a broad request to a team of four agents and a lead, who look across everything at once and act within the rein. Use it for anything wider than one task.",
    parametersJsonSchema: {"type":"object","properties":{"about":{"type":"string","enum":["home","calm","family"]}},"required":["about"]}},
  {name: 'open_screen', description: "Opens one of your full screens for the person when you finish. sanctuary: money worries. horizon: try a big decision (kitchen, baby, time off, moving, stopping work). deals: better prices on bills, done while they watch. scam: a payment that sounds like a scam. defender: everything you watch for. shared: the joint account. story: last month told in one page. travel: card abroad. runway: when the card is paid off. isa: tax year and ISA. vault: what you remember, your log and limits. voice: hands free.",
    parametersJsonSchema: {"type":"object","properties":{"screen":{"type":"string","enum":["sanctuary","horizon","deals","scam","defender","shared","story","travel","runway","isa","vault","voice"]},"name":{"type":"string","description":"scam only: who asked to be paid"},"amount":{"type":"number","description":"scam only"},"about":{"type":"string","enum":["kitchen","baby","off","home","stop","orbit","bright","car"],"description":"horizon or deals only"}},"required":["screen"]}},
  {name: 'block_details', description: "Explains every figure of the named blocks.",
    parametersJsonSchema: {"type":"object","properties":{"blocks":{"type":"array","items":{"type":"string"}}},"required":["blocks"]}},
  {name: 'run_blocks', description: "Runs calculation blocks and returns their facts. The only source of worked-out figures.",
    parametersJsonSchema: {"type":"object","properties":{"runs":{"type":"array","items":{"type":"object","properties":{"block":{"type":"string"},"id":{"type":"string"},"figures":{"type":"object"}},"required":["block","id","figures"]}}},"required":["runs"]}},
  {name: 'show_answer', description: "Checks the composition and shows it to the person as a card.",
    parametersJsonSchema: {"type":"object","properties":{"composition":{"type":"object"}},"required":["composition"]}},
];

const text = { type: 'string' };
const GUIDANCE = [
  { name: 'money_guidance', description: 'Official UK guidance on saving, ISAs, pensions, tax, benefits, debt and scams: GOV.UK text with its source, or links. Call it before stating a real allowance, rate or limit. The first call gives the first section and lists the others.',
    parametersJsonSchema: { type: 'object', properties: { topic: { type: 'string', enum: Object.keys(TOPICS) }, section: { type: 'string', description: 'A section id from an earlier reply' } }, required: ['topic'] } },
];
const FCA = [
  { name: 'find_firm', description: 'Searches the FCA Financial Services Register by firm name. Gives names, reference numbers and status. Similar names are common, so use check_firm on the right one next.',
    parametersJsonSchema: { type: 'object', properties: { name: text }, required: ['name'] } },
  { name: 'check_firm', description: 'Looks up a firm on the FCA Register by its reference number, and compares the name, phone or website the person was given with the official ones. A match does not show that a payment is safe.',
    parametersJsonSchema: { type: 'object', properties: { frn: { type: 'string', description: 'Firm reference number, six or seven digits' }, name: text, phone: text, website: text }, required: ['frn'] } },
  { name: 'find_rule', description: `Gives the official FCA Handbook page for a rule such as "PRIN 2A.2". A link only: the rule has not been read. Sourcebooks: ${Object.keys(SOURCEBOOKS).join(', ')}.`,
    parametersJsonSchema: { type: 'object', properties: { reference: text }, required: ['reference'] } },
];

export const lookupsFor = (env) => (env.FCA_LOOKUPS === 'on' ? [...GUIDANCE, ...FCA] : GUIDANCE);
export const toolsFor = (env) => [...appTools, ...lookupsFor(env)];

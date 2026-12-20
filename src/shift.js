import { campaign } from './campaign.js';
const state = await campaign('runs/shift');
console.log(state.status, state.trials.length, 'trials');
if (state.status === 'halted') process.exitCode = 1;

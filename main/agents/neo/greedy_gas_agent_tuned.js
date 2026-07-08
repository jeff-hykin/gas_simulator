import base from './greedy_gas_agent.js'

// Two-way-tuned greedy. The stock greedy abandons the plume exactly when it
// arrives: at the peak the gradient goes flat, tripping the flat-gradient exit
// (only noise kept the slope non-flat, which is why noise spuriously "helped").
// These knobs stop it giving up on a flat gradient while sitting on high gas.
const create = (cfg = {}) => base.create({
    flatGradientWindow: 100000,   // effectively disable the flat-gradient give-up
    gasRateIncreaseRatio: 0,      // don't bail when the gradient flattens at the peak
    noImprovementTimeout: 60,     // be more patient before returning to route
    interestDropRatio: 0.5,       // tolerate larger dips before losing interest
    ...cfg,
})

export default { info: base.info, create }

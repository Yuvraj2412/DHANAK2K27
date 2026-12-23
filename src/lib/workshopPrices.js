// Lightweight authoritative workshop price/title lookup so CartContext and
// workshopCombos never pull the full 500+ line workshop syllabi & schedules
// catalog into the root client bundle.
export const WORKSHOP_PRICE_MAP = {
  'basic-uav-tech': {
    title: 'Basic UAV Technology and Careers in the UAV Domain',
    price: '₹349',
  },
  'advance-uav-remote-sensing': {
    title: 'Advanced UAV Technology and Basics of Remote Sensing',
    price: '₹399',
  },
  'launch-vehicle': {
    title: 'LIFTOFF — Launch Vehicle Workshop',
    price: '₹349',
  },
  'cubesat-design': {
    title: 'CubeSat Workshop',
    price: '₹349',
  },
  'rovervision-ai': {
    title: 'Vision-Based Rover Autonomy: From Vision to Navigation',
    price: '₹299',
  },
  'deepspace-rl': {
    title: 'Autonomous Control Through Reinforcement Learning',
    price: '₹349',
  },
  'handwriting-deciphering': {
    title: 'Neural Networks from Scratch: Deciphering Handwriting',
    price: '₹299',
  },
  'visual-novel-writing': {
    title: 'Novel Architecture and Visual Novel Writing',
    price: '₹199',
  },
  // Payment testing sandbox workshops (isolated from real workshop combos)
  'test-ws-2': {
    title: 'Test Workshop A (₹2)',
    price: '₹2',
  },
  'test-ws-3': {
    title: 'Test Workshop B (₹3)',
    price: '₹3',
  },
  'test-ws-4': {
    title: 'Test Workshop C (₹4)',
    price: '₹4',
  },
};

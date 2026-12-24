'use client';

import { gsap } from 'gsap';
import { CustomEase } from 'gsap/CustomEase';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

// The viewer's own curve (packages/viewer/src/motion/motion.ts), so the page moves as it does.
gsap.registerPlugin(CustomEase, ScrollTrigger);
CustomEase.create('stackmap.out', '0.23, 1, 0.32, 1');

export { gsap, ScrollTrigger };

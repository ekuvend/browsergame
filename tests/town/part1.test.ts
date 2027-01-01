import { it } from 'vitest';
import { drive } from './drive';
import { furniture } from './furniture';

it('streets are drivable, quarter 1 of the map', () => drive(0, 4), 110000);

it('what stands in the streets, quarter 1 of the map', () => furniture(0, 4), 110000);

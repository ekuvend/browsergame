import { it } from 'vitest';
import { drive } from './drive';
import { furniture } from './furniture';

it('streets are drivable, quarter 2 of the map', () => drive(1, 4), 110000);

it('what stands in the streets, quarter 2 of the map', () => furniture(1, 4), 110000);

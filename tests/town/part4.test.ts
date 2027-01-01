import { it } from 'vitest';
import { drive } from './drive';
import { furniture } from './furniture';

it('streets are drivable, quarter 4 of the map', () => drive(3, 4), 110000);

it('what stands in the streets, quarter 4 of the map', () => furniture(3, 4), 110000);

import { it } from 'vitest';
import { drive } from './drive';
import { furniture } from './furniture';

it('streets are drivable, quarter 3 of the map', () => drive(2, 4), 110000);

it('what stands in the streets, quarter 3 of the map', () => furniture(2, 4), 110000);

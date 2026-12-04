// Preview build copies the canonical implementation beside this entry point.
import { production } from '../src/server.js';
export const config = { api: { bodyParser: false } };
let serve;
export default (req, res) => (serve ??= production())(req, res);

// Cambia a mano el plan de un dueño (tarjeta 4.3), hasta que haya cobro:
//   npm run plan -w server -- <email|clerkUserId> <gratuito|esencial|plus>
// Con email, el dueño tiene que haber entrado al panel al menos una vez.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const { setOwnerPlan } = require('../services/plan.service');
const { PLAN_VALUES } = require('../config/plans');

const [quien, plan] = process.argv.slice(2);

if (!quien || !PLAN_VALUES.includes(plan)) {
    console.error(`Uso: npm run plan -w server -- <email|clerkUserId> <${PLAN_VALUES.join('|')}>`);
    process.exit(1);
}

connectDB()
    .then(async () => {
        const filtro = quien.includes('@') ? { email: quien } : { clerkUserId: quien };
        const account = await setOwnerPlan(filtro, plan);
        console.log(`✅ ${account.email || account.clerkUserId} ahora tiene el plan ${account.plan}`);
    })
    .catch((e) => { console.error('❌', e.message); process.exitCode = 1; })
    .finally(() => mongoose.connection.close());

const Task = require('../models/Task');
const Reminder = require('../models/Reminder');
const User = require('../models/User');
const TempOTP = require('../models/TempOTP');
const { sendTaskReminderEmail } = require('./emailService');

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Process Task HH:MM reminders (IST) and Reminder documents by scheduledTime.
 * Task reminders: if a minute is missed, still fire within a 2-minute grace window
 * by matching current IST minute OR previous minute when notified is still false.
 */
const checkReminders = async () => {
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const hour = Number(parts.find((p) => p.type === 'hour').value);
    const minute = Number(parts.find((p) => p.type === 'minute').value);
    const pad = (n) => String(n).padStart(2, '0');
    const currentHHMM = `${pad(hour)}:${pad(minute)}`;
    const prevMinuteTotal = hour * 60 + minute - 1;
    const prevHHMM =
      prevMinuteTotal < 0
        ? '23:59'
        : `${pad(Math.floor(prevMinuteTotal / 60) % 24)}:${pad(((prevMinuteTotal % 60) + 60) % 60)}`;

    console.log(`[Cron] Checking reminders for IST ${currentHHMM} (prev grace ${prevHHMM})`);

    // ---- Task HH:MM reminders ----
    const dueTasks = await Task.find({
      status: 'pending',
      reminderSet: true,
      reminderTime: { $in: [currentHHMM, prevHHMM] },
      notified: false,
    }).populate('userId');

    for (const task of dueTasks) {
      if (!task.userId || !task.userId.email) continue;
      try {
        const safeTask = {
          ...task.toObject?.() || task,
          taskName: escapeHtml(task.taskName),
          description: task.description ? escapeHtml(task.description) : '',
        };
        await sendTaskReminderEmail(task.userId.email, safeTask);
        task.notified = true;
        await task.save();
        console.log(`[Cron] Sent task reminder: "${task.taskName}" → ${task.userId.email}`);
      } catch (err) {
        console.error(`[Cron] Failed task reminder ${task._id}:`, err.message);
      }
    }

    // ---- Reminder model documents ----
    const dueReminders = await Reminder.find({
      sent: false,
      status: { $in: ['pending', 'failed'] },
      scheduledTime: { $lte: now },
      retries: { $lt: 3 },
    });

    for (const reminder of dueReminders) {
      try {
        const user = await User.findById(reminder.userId);
        if (!user?.email) {
          reminder.status = 'failed';
          reminder.retries = (reminder.retries || 0) + 1;
          await reminder.save();
          continue;
        }

        if (reminder.notificationType === 'email' || !reminder.notificationType) {
          await sendTaskReminderEmail(user.email, {
            taskName: escapeHtml(reminder.message),
            description: reminder.taskId ? 'Linked task reminder' : '',
          });
        }

        reminder.sent = true;
        reminder.sentAt = new Date();
        reminder.status = 'sent';
        await reminder.save();
        console.log(`[Cron] Sent Reminder ${reminder._id} → ${user.email}`);
      } catch (err) {
        reminder.retries = (reminder.retries || 0) + 1;
        reminder.status = reminder.retries >= (reminder.maxRetries || 3) ? 'failed' : 'pending';
        await reminder.save();
        console.error(`[Cron] Failed Reminder ${reminder._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[Cron] Error running reminder job:', err);
  }
};

const cleanupOldTasks = async () => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const oldTasks = await Task.find({
      status: { $in: ['completed', 'cancelled'] },
      updatedAt: { $lt: thirtyDaysAgo },
    }, '_id');
    const oldTaskIds = oldTasks.map((t) => t._id);

    if (oldTaskIds.length > 0) {
      await Reminder.deleteMany({ taskId: { $in: oldTaskIds } });
      const result = await Task.deleteMany({ _id: { $in: oldTaskIds } });
      console.log(`[Cron] Cleaned up ${result.deletedCount} archived tasks.`);
    }
  } catch (err) {
    console.error('[Cron] Error cleaning up archived tasks:', err);
  }

  // Postgres has no TTL indexes: remove expired OTPs and reminders older than 7 days here
  try {
    const otpResult = await TempOTP.deleteMany({ expiresAt: { $lt: new Date() } });
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const remResult = await Reminder.deleteMany({ scheduledTime: { $lt: weekAgo } });
    console.log(`[Cron] Removed ${otpResult.deletedCount} expired OTPs and ${remResult.deletedCount} old reminders.`);
  } catch (err) {
    console.error('[Cron] Error cleaning up expired OTPs/reminders:', err);
  }
};

const startCronJobs = () => {
  console.log('Scheduled Cron Triggers active (Workers).');
};

module.exports = {
  checkReminders,
  cleanupOldTasks,
  startCronJobs,
};

package nl.staninna.splititer.ui

import android.content.Context
import androidx.annotation.StringRes
import nl.staninna.splititer.R
import nl.staninna.splititer.data.Events

fun builtinCategoryName(context: Context, key: String): String = context.getString(
    when (key) {
        "groceries" -> R.string.cat_groceries
        "eating_out" -> R.string.cat_eating_out
        "transport" -> R.string.cat_transport
        "stay" -> R.string.cat_stay
        "activities" -> R.string.cat_activities
        "household" -> R.string.cat_household
        "bills" -> R.string.cat_bills
        "gifts" -> R.string.cat_gifts
        else -> R.string.cat_other
    },
)

@StringRes
fun kindLabel(kind: String): Int = when (kind) {
    "income" -> R.string.kind_income
    "transfer" -> R.string.kind_transfer
    "payment" -> R.string.kind_payment
    else -> R.string.kind_expense
}

/** What a queued event will do, for the "not synced yet" list. */
@StringRes
fun queuedLabel(type: String): Int = when (type) {
    Events.LEDGER_CREATED -> R.string.queued_ledger_created
    Events.LEDGER_UPDATED -> R.string.queued_ledger_updated
    Events.LEDGER_ARCHIVED -> R.string.queued_ledger_archived
    Events.LEDGER_UNARCHIVED -> R.string.queued_ledger_unarchived
    Events.LEDGER_DELETE_REQUESTED -> R.string.queued_delete_requested
    Events.LEDGER_DELETE_CONFIRMED -> R.string.queued_delete_confirmed
    Events.LEDGER_DELETE_DECLINED -> R.string.queued_delete_declined
    Events.LEDGER_DELETE_CANCELLED -> R.string.queued_delete_cancelled
    Events.MEMBER_ADDED -> R.string.queued_member_added
    Events.MEMBER_RENAMED -> R.string.queued_member_renamed
    Events.MEMBER_LINKED -> R.string.queued_member_linked
    Events.MEMBER_LEFT -> R.string.queued_member_left
    Events.MEMBER_REJOINED -> R.string.queued_member_rejoined
    Events.CATEGORY_ADDED -> R.string.queued_category_added
    Events.CATEGORY_UPDATED -> R.string.queued_category_updated
    Events.CATEGORY_REMOVED -> R.string.queued_category_removed
    Events.ENTRY_CREATED -> R.string.queued_entry_created
    Events.ENTRY_REVISED -> R.string.queued_entry_revised
    Events.ENTRY_VOIDED -> R.string.queued_entry_voided
    Events.ENTRY_RESTORED -> R.string.queued_entry_restored
    Events.RULE_CREATED -> R.string.queued_rule_created
    Events.RULE_UPDATED -> R.string.queued_rule_updated
    Events.RULE_STOPPED -> R.string.queued_rule_stopped
    Events.RULE_SKIPPED -> R.string.queued_rule_skipped
    Events.PAYMENT_REQUESTED -> R.string.queued_payment_requested
    Events.PAYMENT_LINK_SET -> R.string.queued_payment_link_set
    Events.PAYMENT_CANCELLED -> R.string.queued_payment_cancelled
    Events.SETTLEMENT_CONFIRMED -> R.string.queued_settlement_confirmed
    Events.SETTLEMENT_DISPUTED -> R.string.queued_settlement_disputed
    else -> R.string.queued_other
}

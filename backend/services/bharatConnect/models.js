module.exports = {
  User: require("../../model/userModel"),

  Customer: require(
    "../../model/bharatConnect/bharatConnectCustomerModel"
  ),

  Contact: require(
    "../../model/bharatConnect/bharatConnectContactModel"
  ),

  Account: require(
    "../../model/bharatConnect/bharatConnectAccountModel"
  ),

  Thread: require(
    "../../model/bharatConnect/bharatConnectThreadModel"
  ),

  Message: require(
    "../../model/bharatConnect/bharatConnectMessageModel"
  ),

  Mailbox: require(
    "../../model/bharatConnect/bharatConnectMailboxModel"
  ),

  Attachment: require(
    "../../model/bharatConnect/bharatConnectAttachmentModel"
  ),

  CustomerLink: require(
    "../../model/bharatConnect/bharatConnectCustomerLinkModel"
  ),

  BusinessLink: require(
    "../../model/bharatConnect/bharatConnectBusinessLinkModel"
  ),

  FollowUp: require(
    "../../model/bharatConnect/bharatConnectFollowUpModel"
  ),

  Sync: require(
    "../../model/bharatConnect/bharatConnectSyncModel"
  ),

  Audit: require(
    "../../model/bharatConnect/bharatConnectAuditModel"
  ),

  OAuthState: require(
    "../../model/bharatConnect/bharatConnectOAuthStateModel"
  ),

  Outbox: require(
    "../../model/bharatConnect/bharatConnectOutboxModel"
  ),
};
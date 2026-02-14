You have 2 delicate MCP servers at your disposal, which you should NEVER use if not explicitly instructed as these hook up to the production databases. 

1. market_db_prod

2. user_db_prod

When the users refer to a database, they will always refer to a locally running DOCKER MANAGED database, never the production database. Thus don't touch the prod dbs under any circumstances. 
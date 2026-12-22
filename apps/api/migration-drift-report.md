# Drift Prisma ↔ Supabase produção — relatório por migration

Gerado: 2026-12-22T03:44:25.776Z | migrations analisadas: 73 | PRESENT=60 PARTIAL=6 MISSING=0 COMPLEX=1 DATA=5

| Migration | Veredicto | Ação recomendada | Falhas |
| --- | --- | --- | --- |
| 20261117014958_init | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117030633_production_printing_crm_purchasing | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117031524_modifiers_and_combos | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117032038_order_creator | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117032716_providers_shifts_reversal | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117041500_print_job_claim_owner | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117042000_user_employee_link | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117051000_usernames_forced_password_change | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117060000_tenant_licenses_modules | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117070000_saas_plans_provisioning | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117071000_license_price_snapshot | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117072000_master_mfa | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117073000_password_recovery | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117080000_operations_catalog_settings | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117090000_whatsapp_bot | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117090500_whatsapp_manager | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117135749_fiscal_registries | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117144807_product_image | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117145725_product_flags | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117150000_nfce_numbering | PARTIAL | aplicar/ajustar itens ausentes: index:FiscalNumbering_tenantId_kind_key | index:FiscalNumbering_tenantId_kind_key |
| 20261117154804_pos_devices | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117155038_store_images | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117155412_product_type_notes | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117160000_windows_printers | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117170000_product_free_price | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117171000_product_description_visibility | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117172000_fractional_product_quantities | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117173000_product_pickup_ticket | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117183500_product_stock_control | SEM-DDL | revisar manualmente (vazia ou só comentários) | — |
| 20261117192000_product_stock_tracking | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117193000_product_packaging | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117200000_order_promissory_receivable | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261117210000_fiscal_module | PARTIAL | aplicar/ajustar itens ausentes: index:FiscalNumbering_tenantId_kind_environment_key | index:FiscalNumbering_tenantId_kind_environment_key |
| 20261117220000_fiscal_certificates_cfop | COMPLEX-OK | estrutura presente; DROP/RENAME históricos já consumidos por migrations posteriores | — |
| 20261118000000_commercial_management | PARTIAL | aplicar/ajustar itens ausentes: index:SaaSInvoice_tenantId_reference_open_key | index:SaaSInvoice_tenantId_reference_open_key |
| 20261118120000_support_leads_profit | DATA | estrutura presente; conferir pontualmente os dados da migration | — |
| 20261118140000_delivery_central | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261118150000_grant_rm_modules_to_full_tenants | DATA | estrutura presente; conferir pontualmente os dados da migration | — |
| 20261119000000_user_appearance | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261119120000_smart_migration | PARTIAL | aplicar/ajustar itens ausentes: index:MigrationSession_tenantId_running_key | index:MigrationSession_tenantId_running_key |
| 20261119180000_migration_finance_scope | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261119230000_pricing_costs | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261120120000_migration_backup | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261120180000_tef_core | PARTIAL | aplicar/ajustar itens ausentes: index:TefTransaction_tenant_provider_nsu_key | index:TefTransaction_tenant_provider_nsu_key |
| 20261120200000_super_ai | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121100000_print_dedup | PARTIAL | aplicar/ajustar itens ausentes: index:PrintJob_tenantId_dedupKey_key | index:PrintJob_tenantId_dedupKey_key |
| 20261121110000_migration_unit | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121120000_crm_loyalty | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121130000_stock_intelligence | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121140000_service_flow | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121150000_automations | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121160000_commission_rules | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121170000_unit_prices | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121180000_reconciliation_closings | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261121190000_kds_stages | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122000000_module_network | DATA | estrutura presente; conferir pontualmente os dados da migration | — |
| 20261122010000_whatsapp_db_auth_ai_config | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122020000_worker_heartbeat | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122030000_whatsapp_agent | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122040000_whatsapp_pipeline_status | DATA | estrutura presente; conferir pontualmente os dados da migration | — |
| 20261122050000_whatsapp_chat_queue_index | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122060000_product_models | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122070000_company_registry_contracts | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122080000_payment_methods_digital_menu | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261122090000_access_control | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261220000000_marketplace_provider_config | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261220000001_webhook_log_backfill | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261220000002_ifood_sync_runs | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261221000000_module_homologations | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261222000000_rm_connect_dda | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261222010000_keeta_rename | DATA | estrutura presente; conferir pontualmente os dados da migration | — |
| 20261222020000_partner_sync_runs | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
| 20261222030000_product_personalization_flags | PRESENT | migrate resolve --applied (estrutura 100% comprovada) | — |
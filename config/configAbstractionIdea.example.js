var user_settings = {
	"techniques_config" : {
		"GPIO" : {
			"pins":"xy",
			"actions" : {
				"shutdown_main_machine" : {
					"pulseMs" :300//sovrascirve il default che useremo per qyeull'azione
				}
			}
		},
		"ssh_command": {

			"actions" : {
				"shutdown_main_machine" : {
					"command" : "poweroff"//sovrascirve il default che useremo per qyeull'azione
				}
			}
		}
	},
	"actions_config" : {
		"check_main_machine_state" : {
			"ssh" : {"default":true}
		},
		"shutdown_main_machine" : {
			"fallback_actions" : {
				"send_message" : "Non rieco a spegnere belva"
			}
		}
	}
		
}
var messaging_actions = {
	"actions" : {
		"send_message" : {
			"description": "Send a message to the boss",
			"techniques" : {// la prima è sempre il default a meno che un default differente sia specificato in user_settings.actions_config
				"telegram" : {
					"description": "using telegram",
				},
				"email" : {
					"description": "using email",
				},
				"whattsapp" : {
					"description": "using whattsapp",
				}
			},
			"returns": {
				'sent' : "message sent",
				'error:errorMSg' : "message sending errored with the following error message: $errorMsg"
			}
		},
	}
}
var actions = {//messaging_actions e altri oggetti verranno poi mergiati..tengo diviso solo per ordine
	"actions" : {
		"check_main_machine_state" : {
			"description": "Check if the main machine is powered on or off",
			"techniques" : {
				"GPIO" : {
					"description": "using GDPIO pins connected to power jumpers",
				},
				"smart_plug" : {
					"description": "using smart plug consumption data",
				},
				"ssh_command" : {
					"description": "using ssh connection",
				}
			},
			"returns": {
				'on' : "is powered on",
				'off' : "is powered off"
			}
		},
		"check_main_machine_busyness" : {
			"description": "Check if the main machine is in idle or not",
			"techniques" : {
				
				"ssh_command" : {
					"description": "using ssh connection",
				}
			},
			"returns": {
				'idle' : "is on idle",
				'busy' : "is working"
			}
		},
		"wake_main_machine": {
			"description": "Power on the main machine",
			"label": "POWER ON",
			"requiresConfirmation": false,
			"timeoutMs": 120000,
			"techniques" : {
				"GPIO" : {
					"description": "using GDPIO pins connected to power jumpers",
					"pulseMs":400,
					"pins":"xy_user_settings_placeholder"//per identificare quali pin vengono usare, non so bene come funziona...è un placeholder questo, verranno prese poi dauser_settings
				},
				"smart_plug" : {
					"description": "using smart plug combined with BIOS power loss settings",
					"brand":"xy_user_settings_placeholder",
					"model":"xy_user_settings_placeholder"//creeremo poi tutte le logiche per le prese smart piu utilizzate
				},
				"wake_on_lan" : {
					"description": "using wake on lan magic packet",
				}
			},
			"success_check_actions" : {
				'check_main_machine_state' : {
					'expect': 'on',
					'interval' : 10000,
					'timeout' : 100000
				}
			}

		},
		"shutdown_main_machine": {
			"description": "Power off the main machine",
			"label": "POWER OFF",
			"requiresConfirmation": true,
			"timeoutMs": 120000,
			"techniques" : {
				"GPIO" : {
					"description": "using GDPIO pins connected to power jumpers",
					"pulseMs":400,
					"pins":"xy_user_settings_placeholder"
				},
				
				"ssh_command" : {
					"description": "using ssh shutdown command",
				}
			},
			"required_actions" : {//azioni da svolgere e verificare prima di eseguire azione stessa, in sequenza, devono essere tutte verificate
				'check_main_machine_state' : {
					'expect': 'on',
					'interval' : 1000,
					'timeout' : 3000//cioè prova 3 volte in 3 secondi, se è spento è spento, difficile che non dia "on" subito al primo try se non è acceso..
				},
				'check_main_machine_busyness' : {
					'expect': 'idle',
					'interval' : 10000,
					'timeout' : 120000
				},

			},
			"required_actions_fallback" : {//se le required falliscono allora
				"send_message": "I cannot turn off the machine"
			},
			"success_check_actions" : {
				'check_main_machine_state' : {
					'expect': 'off',
					'interval' : 3000,
					'timeout' : 30000,
					"fallback_actions" : {
						"send_message": "I cannot turn off the machine"
					}
				}
			}

		},
	}
}

var user_projects = {
	'brevaguru' : {
		"name" : "brevaguru",
		"description" : "meteo website",
		"path" : "/home/vibing/brevaguru",
		"extraDirs":false,//se .agents in breavguru/ è ben scritto dovrebbe gia far capire poi al modello su quali extra dir lavorare
		"workflows" : {
			"release" : {
				"description" : "procedura di rilascio dei vari componenti di brevaguru"
			}
		}
		
	}
}
/*


{
  "projects": {
    "demo-app": {
      "name": "Demo Web App",
      "description": "Example full-stack project hosted on your home server",
      "cwd": "/path/to/your/workspace/demo-app",
      "addDirs": [],
      "workflows": {
        "prepare_release": {
          "description": "Wake server via GPIO if off, run targeted tests, build production bundle, push develop (with Telegram HITL approval), return PR link, then shut down if idle",
          "mode": "acp",
          "agent": "agy",
          "model": "gemini-4-hydrogen",
          "effort": "medium",
          "permissionMode": "accept-edits",
          "label": "DEPLOY DEMO",
          "prompt": "Run the project test suite, build the production bundle, push develop (never master/main), and return a concise summary with the PR link.",
          "wakeServer": true,
          "autoShutdownOnFinish": true,
          "timeoutMs": 300000
        },
        "deep_code_review": {
          "description": "Read-only architectural review of pending changes using a high-reasoning model",
          "mode": "acp",
          "agent": "claude",
          "model": "claude-opus-5-5",
          "effort": "high",
          "permissionMode": "plan",
          "label": "CODE REVIEW",
          "prompt": "Review uncommitted changes and summarize correctness, security, and edge-case risks.",
          "wakeServer": true,
          "autoShutdownOnFinish": false,
          "timeoutMs": 240000
        },
        "health_check": {
          "description": "Deterministic zero-token HTTP health check against the production endpoint",
          "mode": "script",
          "label": "HEALTH CHECK",
          "command": "curl -sS -o /dev/null -w 'HTTP %{http_code} in %{time_total}s\\n' https://example.com/",
          "wakeServer": false,
          "autoShutdownOnFinish": false,
          "timeoutMs": 20000
        }
      }
    },
    "homelab-power": {
      "name": "Home Server Power (GPIO)",
      "description": "Physical power-on via optocoupler-isolated GPIO (PWR_SW + PWR_LED) and graceful SSH shutdown",
      "cwd": "/",
      "workflows": {
        "wake_server": {
          "description": "Check electrical/SSH state; if OFF, pulse GPIO PWR_SW for 400ms and wait until SSH is ready",
          "mode": "power",
          "action": "on",
          "pulseMs": 400,
          "waitForSsh": true,
          "requiresConfirmation": false,
          "label": "POWER ON",
          "timeoutMs": 120000
        },
        "shutdown_server": {
          "description": "Verify no active jobs/sessions (idle-check), ask explicit Telegram confirmation, then run graceful SSH shutdown",
          "mode": "power",
          "action": "off",
          "requiresConfirmation": true,
          "checkIdleFirst": true,
          "label": "SHUTDOWN",
          "timeoutMs": 60000
        }
      }
    }
  }
}

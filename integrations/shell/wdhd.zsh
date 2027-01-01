autoload -Uz add-zsh-hook
typeset -g WDHD_SIGNAL="${${(%):-%x}:A:h}/signal.cjs"
wdhd_command_started() { node "$WDHD_SIGNAL" start "$$" </dev/null >/dev/null 2>&1 &! }
wdhd_command_ended() { node "$WDHD_SIGNAL" tick "$$" </dev/null >/dev/null 2>&1 &! }
add-zsh-hook preexec wdhd_command_started
add-zsh-hook precmd wdhd_command_ended

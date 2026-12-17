do $fix$
declare j record; c text; n int:=0;
begin
 if clock_timestamp() >= timestamptz '2026-12-17 21:00+09' then raise exception 'expired'; end if;
 for j in select jobid,command from cron.job where active and jobname in ('dangu-1217-start','dangu-1217-end') loop
 c:=j.command;
 if position($v$strawberry-nonsan-35-1217',0,7500,7900$v$ in c)=0 then raise exception 'unexpected prices'; end if;
 c:=replace(c,$v$strawberry-nonsan-35-1217',0,7500,7900$v$,$v$strawberry-nonsan-35-1217',0,6900,7900$v$);
 if position($v$strawberry-chungju-35-1217',0,7900,8500$v$ in c)=0 then raise exception 'unexpected prices'; end if;
 c:=replace(c,$v$strawberry-chungju-35-1217',0,7900,8500$v$,$v$strawberry-chungju-35-1217',0,7500,8500$v$);
 if position($v$strawberry-schi-1kg',15000,18800,19800$v$ in c)=0 then raise exception 'unexpected prices'; end if;
 c:=replace(c,$v$strawberry-schi-1kg',15000,18800,19800$v$,$v$strawberry-schi-1kg',15000,17800,19800$v$);
 perform cron.alter_job(j.jobid,command:=c);
 n:=n+1;
 end loop;
 if n<>2 then raise exception 'missing job'; end if;
end $fix$;

